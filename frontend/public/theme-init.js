// 在页面渲染前应用主题，避免暗色模式首屏闪白（与 src/stores/theme.ts 保持一致）
;(function () {
  try {
    var raw = localStorage.getItem('qx.theme')
    var mode = raw ? (JSON.parse(raw).state || {}).mode : 'auto'
    var dark = mode === 'dark' || (mode !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches)
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  } catch (e) {
    /* ignore */
  }
})()
