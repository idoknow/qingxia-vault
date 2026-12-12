package security

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"math"
	mathrand "math/rand"
	"time"

	"github.com/redis/go-redis/v9"
)

const (
	captchaWidth  = 340
	captchaHeight = 180
	captchaPiece  = 56
	captchaTTL    = 3 * time.Minute
	ticketTTL     = 5 * time.Minute

	// handleWidth 是前端滑块的宽度；滑动模式下只要求把滑块推到轨道最右端。
	handleWidth = 52
)

// 验证码模式：slide = 把滑块从左推到右侧即可；puzzle = 拼图缺口对齐（旧版）。
const (
	ModeSlide  = "slide"
	ModePuzzle = "puzzle"
)

var (
	ErrCaptchaExpired = errors.New("验证码已失效，请刷新后重试")
	ErrCaptchaWrong   = errors.New("滑块位置不正确，请重试")
	ErrCaptchaShort   = errors.New("请把滑块拖到最右侧")
	ErrCaptchaBot     = errors.New("滑动轨迹异常，请人工重试")
)

// Challenge 是下发给前端的滑块挑战，答案只在服务端保存。
type Challenge struct {
	ID        string `json:"challenge_id"`
	Mode      string `json:"mode"`
	Bg        string `json:"bg,omitempty"`
	Piece     string `json:"piece,omitempty"`
	Width     int    `json:"width"`
	Height    int    `json:"height"`
	PieceSize int    `json:"piece_size"`
	PieceY    int    `json:"piece_y"`
	Tolerance int    `json:"tolerance"`
	// RequiredX 是滑动模式下的判定阈值（拖到该位置即视为到底）。
	RequiredX int `json:"required_x"`
}

// Point 是拖拽轨迹采样点，T 为毫秒时间戳。
type Point struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	T float64 `json:"t"`
}

type Captcha struct {
	rdb       *redis.Client
	tolerance int
	mode      string
}

func NewCaptcha(rdb *redis.Client, tolerance int, mode string) *Captcha {
	if tolerance <= 0 {
		tolerance = 3
	}
	if mode != ModePuzzle {
		mode = ModeSlide
	}
	return &Captcha{rdb: rdb, tolerance: tolerance, mode: mode}
}

// slideRequiredX 返回滑动模式下"拖到底"的判定位置：轨道可用行程的 92%。
func slideRequiredX() int {
	return int(math.Round(float64(captchaWidth-handleWidth) * 0.92))
}

type captchaAnswer struct {
	Mode      string  `json:"mode"`
	X         float64 `json:"x"`
	Y         int     `json:"y"`
	RequiredX float64 `json:"required_x"`
	CreatedAt int64   `json:"created_at"`
	FP        string  `json:"fp"`
}

// New 生成挑战。slide 模式不渲染拼图，只下发轨道尺寸与阈值。
func (c *Captcha) New(ctx context.Context, fp string) (*Challenge, error) {
	id, err := randomHex(16)
	if err != nil {
		return nil, err
	}

	if c.mode == ModeSlide {
		required := slideRequiredX()
		answer := captchaAnswer{Mode: ModeSlide, RequiredX: float64(required), CreatedAt: time.Now().Unix(), FP: fp}
		raw, _ := json.Marshal(answer)
		if err := c.rdb.Set(ctx, "captcha:"+id, raw, captchaTTL).Err(); err != nil {
			return nil, err
		}
		return &Challenge{
			ID:        id,
			Mode:      ModeSlide,
			Width:     captchaWidth,
			Height:    captchaHeight,
			Tolerance: c.tolerance,
			RequiredX: required,
		}, nil
	}

	seed, err := randomSeed()
	if err != nil {
		return nil, err
	}
	targetX := 40 + seed.Intn(captchaWidth-captchaPiece-60)
	targetY := 20 + seed.Intn(captchaHeight-captchaPiece-30)

	base := renderPattern(seed.Int63(), captchaWidth, captchaHeight)
	piece := image.NewRGBA(image.Rect(0, 0, captchaPiece, captchaPiece))
	draw.Draw(piece, piece.Bounds(), base, image.Pt(targetX, targetY), draw.Src)
	drawBorder(piece, color.RGBA{255, 255, 255, 200}, color.RGBA{10, 10, 10, 60})

	canvas := image.NewRGBA(base.Bounds())
	draw.Draw(canvas, canvas.Bounds(), base, image.Point{}, draw.Src)
	hole := image.NewRGBA(image.Rect(0, 0, captchaPiece, captchaPiece))
	draw.Draw(hole, hole.Bounds(), &image.Uniform{C: color.RGBA{10, 10, 10, 168}}, image.Point{}, draw.Src)
	draw.Draw(canvas, image.Rect(targetX, targetY, targetX+captchaPiece, targetY+captchaPiece),
		hole, image.Point{}, draw.Over)
	drawBorderRect(canvas, image.Rect(targetX, targetY, targetX+captchaPiece, targetY+captchaPiece), color.RGBA{255, 255, 255, 235})

	bgData, err := encodePNG(canvas)
	if err != nil {
		return nil, err
	}
	pieceData, err := encodePNG(piece)
	if err != nil {
		return nil, err
	}

	answer := captchaAnswer{Mode: ModePuzzle, X: float64(targetX), Y: targetY, CreatedAt: time.Now().Unix(), FP: fp}
	raw, _ := json.Marshal(answer)
	if err := c.rdb.Set(ctx, "captcha:"+id, raw, captchaTTL).Err(); err != nil {
		return nil, err
	}
	return &Challenge{
		ID:        id,
		Mode:      ModePuzzle,
		Bg:        dataURI(bgData),
		Piece:     dataURI(pieceData),
		Width:     captchaWidth,
		Height:    captchaHeight,
		PieceSize: captchaPiece,
		PieceY:    targetY,
		Tolerance: c.tolerance,
	}, nil
}

// Verify 校验滑动结果与轨迹特征，通过后签发一次性通行票据。
func (c *Captcha) Verify(ctx context.Context, id string, offset float64, track []Point, fp string) (string, error) {
	key := "captcha:" + id
	raw, err := c.rdb.GetDel(ctx, key).Result()
	if err != nil || raw == "" {
		return "", ErrCaptchaExpired
	}
	var ans captchaAnswer
	if err := json.Unmarshal([]byte(raw), &ans); err != nil {
		return "", ErrCaptchaExpired
	}
	if fp != "" && ans.FP != "" && ans.FP != fp {
		return "", ErrCaptchaBot
	}

	target := ans.X
	if ans.Mode == ModeSlide {
		if ans.RequiredX <= 0 {
			ans.RequiredX = float64(slideRequiredX())
		}
		if offset < ans.RequiredX {
			return "", ErrCaptchaShort
		}
		// 滑动模式只要求拖到底，不对齐任何缺口；轨迹分析以实际到达位置为准。
		target = offset
	} else if math.Abs(offset-target) > float64(c.tolerance) {
		return "", ErrCaptchaWrong
	}

	if err := analyzeTrack(track, target, ans.Mode != ModeSlide); err != nil {
		return "", err
	}
	ticket, err := randomHex(24)
	if err != nil {
		return "", err
	}
	if err := c.rdb.Set(ctx, "capseal:"+ticket, fp, ticketTTL).Err(); err != nil {
		return "", err
	}
	return ticket, nil
}

// ConsumeTicket 原子消费验证票据（GETDEL），用于登录等高敏接口。
func (c *Captcha) ConsumeTicket(ctx context.Context, ticket string) bool {
	if ticket == "" {
		return false
	}
	v, err := c.rdb.GetDel(ctx, "capseal:"+ticket).Result()
	return err == nil && v != ""
}

// analyzeTrack 做行为特征检查。strict=false 用于"拖到最右侧"的滑动模式：
// 鼠标横向直拖是正常人类行为，因此放宽垂直抖动与速度方差的要求。
func analyzeTrack(track []Point, target float64, strict bool) error {
	minPoints := 4
	minDuration := 120.0
	forwardRatio := 0.75
	if strict {
		minPoints = 6
		minDuration = 220.0
		forwardRatio = 0.82
	}
	if len(track) < minPoints {
		return ErrCaptchaBot
	}
	first, last := track[0], track[len(track)-1]
	duration := last.T - first.T
	if duration < minDuration || duration > 20000 {
		return ErrCaptchaBot
	}
	if last.X < target-2 {
		return ErrCaptchaBot
	}
	forward := 0
	for i := 1; i < len(track); i++ {
		if track[i].T < track[i-1].T {
			return ErrCaptchaBot
		}
		if track[i].X >= track[i-1].X-0.5 {
			forward++
		}
	}
	if float64(forward)/float64(len(track)-1) < forwardRatio {
		return ErrCaptchaBot
	}
	if !strict {
		return nil
	}
	minY, maxY := track[0].Y, track[0].Y
	for _, p := range track {
		minY = math.Min(minY, p.Y)
		maxY = math.Max(maxY, p.Y)
	}
	if maxY-minY < 0.4 {
		return ErrCaptchaBot
	}
	// 速度方差检测：脚本常以恒定速度直线移动。
	var speeds []float64
	for i := 1; i < len(track); i++ {
		dt := track[i].T - track[i-1].T
		if dt <= 0 {
			continue
		}
		speeds = append(speeds, (track[i].X-track[i-1].X)/dt)
	}
	if len(speeds) < 4 {
		return ErrCaptchaBot
	}
	var sum float64
	for _, s := range speeds {
		sum += s
	}
	mean := sum / float64(len(speeds))
	if mean <= 0 {
		return ErrCaptchaBot
	}
	var variance float64
	for _, s := range speeds {
		d := s - mean
		variance += d * d
	}
	variance /= float64(len(speeds))
	if math.Sqrt(variance)/mean < 0.05 {
		return ErrCaptchaBot
	}
	return nil
}

func renderPattern(seed int64, w, h int) *image.RGBA {
	r := mathrand.New(mathrand.NewSource(seed))
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			base := 236 - int(float64(y)/float64(h)*26)
			n := r.Intn(18) - 9
			v := uint8(clamp(base + n))
			img.SetRGBA(x, y, color.RGBA{v, v, v, 255})
		}
	}
	for i := 0; i < 14; i++ {
		cx, cy := r.Intn(w), r.Intn(h)
		rad := 8 + r.Intn(28)
		shade := uint8(150 + r.Intn(80))
		for y := cy - rad; y <= cy+rad; y++ {
			for x := cx - rad; x <= cx+rad; x++ {
				if x < 0 || y < 0 || x >= w || y >= h {
					continue
				}
				dx, dy := float64(x-cx), float64(y-cy)
				if dx*dx+dy*dy <= float64(rad*rad) {
					old := img.RGBAAt(x, y)
					img.SetRGBA(x, y, color.RGBA{shade, shade, shade, old.A})
				}
			}
		}
	}
	for i := 0; i < 5; i++ {
		x0, y0 := r.Intn(w), r.Intn(h)
		x1, y1 := r.Intn(w), r.Intn(h)
		shade := uint8(90 + r.Intn(60))
		drawLine(img, x0, y0, x1, y1, color.RGBA{shade, shade, shade, 255})
	}
	return img
}

func drawLine(img *image.RGBA, x0, y0, x1, y1 int, c color.RGBA) {
	steps := int(math.Max(math.Abs(float64(x1-x0)), math.Abs(float64(y1-y0))))
	if steps == 0 {
		return
	}
	for i := 0; i <= steps; i++ {
		t := float64(i) / float64(steps)
		x := int(float64(x0) + t*float64(x1-x0))
		y := int(float64(y0) + t*float64(y1-y0))
		if image.Pt(x, y).In(img.Bounds()) {
			img.SetRGBA(x, y, c)
		}
	}
}

func drawBorder(img *image.RGBA, outer, inner color.RGBA) {
	b := img.Bounds()
	for x := b.Min.X; x < b.Max.X; x++ {
		img.SetRGBA(x, b.Min.Y, outer)
		img.SetRGBA(x, b.Max.Y-1, inner)
	}
	for y := b.Min.Y; y < b.Max.Y; y++ {
		img.SetRGBA(b.Min.X, y, outer)
		img.SetRGBA(b.Max.X-1, y, inner)
	}
}

func drawBorderRect(img *image.RGBA, rect image.Rectangle, c color.RGBA) {
	for x := rect.Min.X; x < rect.Max.X; x++ {
		if image.Pt(x, rect.Min.Y).In(img.Bounds()) {
			img.SetRGBA(x, rect.Min.Y, c)
		}
		if image.Pt(x, rect.Max.Y-1).In(img.Bounds()) {
			img.SetRGBA(x, rect.Max.Y-1, c)
		}
	}
	for y := rect.Min.Y; y < rect.Max.Y; y++ {
		if image.Pt(rect.Min.X, y).In(img.Bounds()) {
			img.SetRGBA(rect.Min.X, y, c)
		}
		if image.Pt(rect.Max.X-1, y).In(img.Bounds()) {
			img.SetRGBA(rect.Max.X-1, y, c)
		}
	}
}

func encodePNG(img image.Image) ([]byte, error) {
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func dataURI(b []byte) string {
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(b)
}

func clamp(v int) int {
	if v < 0 {
		return 0
	}
	if v > 255 {
		return 255
	}
	return v
}

func randomSeed() (*mathrand.Rand, error) {
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		return nil, err
	}
	return mathrand.New(mathrand.NewSource(int64(binary.BigEndian.Uint64(b[:])))), nil
}

func randomHex(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return fmt.Sprintf("%x", b), nil
}
