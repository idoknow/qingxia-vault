/// <reference lib="webworker" />
/**
 * 分片 SHA-256 计算 Worker：避免大文件在主线程读取造成界面卡顿。
 * 支持整体文件哈希（流式读取切片）与单个分片哈希。
 */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

class Sha256 {
  private h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ])
  private buffer = new Uint8Array(64)
  private bufferLen = 0
  private bytesH = 0
  private bytesL = 0
  private w = new Uint32Array(64)

  update(data: Uint8Array) {
    let offset = 0
    const len = data.length
    this.bytesL += len
    if (this.bytesL > 0xffffffff) {
      this.bytesL -= 0x100000000
      this.bytesH += 1
    }
    if (this.bufferLen > 0) {
      const need = 64 - this.bufferLen
      const take = Math.min(need, len)
      this.buffer.set(data.subarray(0, take), this.bufferLen)
      this.bufferLen += take
      offset += take
      if (this.bufferLen === 64) {
        this.block(this.buffer, 0)
        this.bufferLen = 0
      }
    }
    while (offset + 64 <= len) {
      this.block(data, offset)
      offset += 64
    }
    if (offset < len) {
      this.buffer.set(data.subarray(offset), 0)
      this.bufferLen = len - offset
    }
  }

  digest(): string {
    const bitH = (this.bytesH << 3) | (this.bytesL >>> 29)
    const bitL = (this.bytesL << 3) >>> 0
    const padLen = this.bufferLen < 56 ? 56 - this.bufferLen : 120 - this.bufferLen
    const tail = new Uint8Array(padLen + 8)
    tail[0] = 0x80
    const view = new DataView(tail.buffer)
    view.setUint32(padLen, bitH)
    view.setUint32(padLen + 4, bitL)
    this.update(tail)
    const out = new Uint8Array(32)
    const outView = new DataView(out.buffer)
    for (let i = 0; i < 8; i++) outView.setUint32(i * 4, this.h[i])
    return Array.from(out)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  }

  private block(data: Uint8Array, offset: number) {
    const w = this.w
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4
      w[i] = (data[j] << 24) | (data[j + 1] << 16) | (data[j + 2] << 8) | data[j + 3]
    }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15]
      const y = w[i - 2]
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let a = this.h[0]
    let b = this.h[1]
    let c = this.h[2]
    let d = this.h[3]
    let e = this.h[4]
    let f = this.h[5]
    let g = this.h[6]
    let h = this.h[7]
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const ch = (e & f) ^ (~e & g)
      const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (S0 + maj) >>> 0
      h = g
      g = f
      f = e
      e = (d + t1) >>> 0
      d = c
      c = b
      b = a
      a = (t1 + t2) >>> 0
    }
    this.h[0] = (this.h[0] + a) >>> 0
    this.h[1] = (this.h[1] + b) >>> 0
    this.h[2] = (this.h[2] + c) >>> 0
    this.h[3] = (this.h[3] + d) >>> 0
    this.h[4] = (this.h[4] + e) >>> 0
    this.h[5] = (this.h[5] + f) >>> 0
    this.h[6] = (this.h[6] + g) >>> 0
    this.h[7] = (this.h[7] + h) >>> 0
  }
}

interface HashFileRequest {
  type: 'file'
  id: number
  file: File
}

interface HashChunkRequest {
  type: 'chunk'
  id: number
  buffer: ArrayBuffer
}

type HashRequest = HashFileRequest | HashChunkRequest

self.onmessage = async (event: MessageEvent<HashRequest>) => {
  const req = event.data
  try {
    if (req.type === 'file') {
      const hasher = new Sha256()
      const sliceSize = 4 * 1024 * 1024
      let offset = 0
      while (offset < req.file.size) {
        const end = Math.min(offset + sliceSize, req.file.size)
        const buffer = await req.file.slice(offset, end).arrayBuffer()
        hasher.update(new Uint8Array(buffer))
        offset = end
        self.postMessage({ type: 'progress', id: req.id, loaded: offset })
      }
      self.postMessage({ type: 'result', id: req.id, hash: hasher.digest() })
    } else {
      const hasher = new Sha256()
      hasher.update(new Uint8Array(req.buffer))
      self.postMessage({ type: 'result', id: req.id, hash: hasher.digest() })
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: req.id, message: err instanceof Error ? err.message : '哈希计算失败' })
  }
}
