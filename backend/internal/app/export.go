package app

import (
	"fmt"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/xuri/excelize/v2"

	"github.com/idoknow/qingxia-vault/backend/internal/response"
)

func newWorkbook() *excelize.File {
	f := excelize.NewFile()
	_ = f.SetSheetName("Sheet1", "提交汇总")
	return f
}

func headerStyle(f *excelize.File) int {
	style, err := f.NewStyle(&excelize.Style{
		Font:      &excelize.Font{Bold: true, Color: "FFFFFF", Size: 11},
		Fill:      excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"0A0A0A"}},
		Alignment: &excelize.Alignment{Vertical: "center", Horizontal: "center"},
		Border: []excelize.Border{
			{Type: "bottom", Color: "0A0A0A", Style: 1},
		},
	})
	if err != nil {
		return 0
	}
	return style
}

func setSheetHeader(f *excelize.File, sheet string, headers []string) {
	if idx, _ := f.GetSheetIndex(sheet); idx < 0 {
		if _, err := f.NewSheet(sheet); err != nil {
			return
		}
	}
	style := headerStyle(f)
	for i, h := range headers {
		cell, _ := excelize.CoordinatesToCellName(i+1, 1)
		_ = f.SetCellValue(sheet, cell, h)
		if style != 0 {
			_ = f.SetCellStyle(sheet, cell, cell, style)
		}
	}
	_ = f.SetRowHeight(sheet, 1, 24)
	_ = f.SetPanes(sheet, &excelize.Panes{Freeze: true, YSplit: 1, TopLeftCell: "A2", ActivePane: "bottomLeft"})
}

func setSheetRow(f *excelize.File, sheet string, row int, values []any) {
	for i, v := range values {
		cell, _ := excelize.CoordinatesToCellName(i+1, row)
		_ = f.SetCellValue(sheet, cell, v)
	}
}

// writeTitle 将任务名称写入工作表名与文档属性，便于导出的文件可追溯。
func writeTitle(f *excelize.File, sheet, title string) {
	name := title
	if len([]rune(name)) > 28 {
		name = string([]rune(name)[:28])
	}
	if name != "" {
		_ = f.SetSheetName(sheet, name)
	}
	f.SetDocProps(&excelize.DocProperties{Title: title, Creator: "青匣 QingXia"})
}

func appendSummarySheet(f *excelize.File, st taskStats) {
	sheet := "统计概览"
	if idx, _ := f.GetSheetIndex(sheet); idx < 0 {
		_, _ = f.NewSheet(sheet)
	}
	setSheetHeader(f, sheet, []string{"统计项", "数值"})
	rows := [][]any{
		{"参与班级总数", st.Participants},
		{"已完成班级", st.Completed},
		{"进行中班级", st.InProgress},
		{"未开始班级", st.NotStarted},
		{"累计文件份数", st.FileCount},
		{"累计占用空间(MB)", float64(st.TotalSize) / 1024 / 1024},
	}
	for i, r := range rows {
		setSheetRow(f, sheet, i+2, r)
	}
}

func downloadBytes(c *gin.Context, data []byte, filename, contentType string) {
	c.Header("Content-Type", contentType)
	c.Header("Content-Length", fmt.Sprintf("%d", len(data)))
	c.Header("Content-Disposition", contentDisposition("attachment", filename))
	c.Header("Cache-Control", "private, no-store")
	c.Data(http.StatusOK, contentType, data)
}

func sanitizeDownloadName(name string) string {
	name = strings.Map(func(r rune) rune {
		switch r {
		case '/', '\\', ':', '*', '?', '"', '<', '>', '|', '\n', '\r', '\t':
			return '_'
		}
		return r
	}, name)
	if strings.TrimSpace(name) == "" {
		return "青匣导出"
	}
	if len([]rune(name)) > 80 {
		name = string([]rune(name)[:80])
	}
	return name
}

func csvEscape(v string) string {
	if strings.ContainsAny(v, ",\"\n\r") {
		return `"` + strings.ReplaceAll(v, `"`, `""`) + `"`
	}
	return v
}

func (a *App) taskStats(c *gin.Context) {
	task, ok := a.mustTask(c)
	if !ok {
		return
	}
	st, err := a.computeTaskStats(task.ID)
	if err != nil {
		response.ServerError(c, "统计失败")
		return
	}
	type gradeRow struct {
		Grade     string `json:"grade"`
		Classes   int64  `json:"classes"`
		Completed int64  `json:"completed"`
		FileCount int64  `json:"file_count"`
	}
	grades := []gradeRow{}
	a.DB.Table("task_submissions").
		Select(`grade, count(*) as classes,
		        sum(case when is_completed then 1 else 0 end) as completed,
		        sum(file_count) as file_count`).
		Where("task_id = ?", task.ID).Group("grade").Order("grade DESC").Scan(&grades)
	rows, _ := a.submissionRows(task.ID)
	response.OK(c, gin.H{
		"task":        a.toTaskView(task, st, a.currentUser(c)),
		"stats":       st,
		"grades":      grades,
		"submissions": rows,
	})
}
