import dashboardStyles from './style.css?inline'

const node = (tag, content = '', className = '') => {
  const result = document.createElement(tag)
  result.textContent = content
  if (className) result.className = className
  return result
}
export function downloadFile(blob, filename) {
  const url = URL.createObjectURL(blob)
  const download = node('a')
  download.href = url
  download.download = filename
  document.body.append(download)
  download.click()
  download.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

// Lay out the same dashboard at a fixed width so wide tables fit on phones, too.
export async function dashboardScreenshot(label) {
  const width = 1200
  const page = document.getElementById('overview').cloneNode(true)
  page.querySelector('.top-tools').replaceChildren(node('p', label, 'capture-account'))
  page
    .querySelectorAll('.account-controls,.notice,.sort-picker,#setPlan,#emptyAdd')
    .forEach((control) => control.remove())
  const search = document.getElementById('search').value.trim()
  page.querySelector('#search').replaceWith(search ? node('span', `搜索关键词「${search}」`, 'sub') : '')
  page
    .querySelectorAll('tbody button')
    .forEach((button) => button.replaceWith(button.textContent === '设置' ? '—' : button.textContent))

  const style = node(
    'style',
    dashboardStyles +
      `
    html,body{overflow:hidden}
    body{background:#f2f3f5}
    main{padding:30px}
    .panel,.multi-stat,.primary-card{backdrop-filter:none;-webkit-backdrop-filter:none}
    .capture-account{max-width:380px;text-align:right;overflow-wrap:anywhere;color:var(--accent);font-weight:650}
    .daily-list{max-height:none;overflow:visible}
    .table-wrap{overflow:visible}
    .table-wrap table{table-layout:fixed}
    .table-wrap th,.table-wrap td{white-space:normal;overflow-wrap:anywhere}
    .table-wrap th:first-child{width:23%}
    #tableWrap th[data-sort-field="nav"]{width:15%}
    .table-wrap .fund-name{white-space:normal}
    .table-wrap tr > :last-child{display:none}
  `
  )
  const frame = node('iframe')
  frame.setAttribute('sandbox', 'allow-same-origin')
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;height:1px;border:0;`
  const frameLoaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }))
  frame.srcdoc = `<!doctype html><html lang="zh-CN"><head>${style.outerHTML}</head><body>${page.outerHTML}</body></html>`
  document.body.append(frame)
  let height
  try {
    await frameLoaded
    height = Math.ceil(frame.contentDocument.querySelector('main').getBoundingClientRect().height)
  } finally {
    frame.remove()
  }

  page.querySelectorAll('th button').forEach((button) => button.replaceWith(button.textContent))
  const body = node('body')
  body.append(style, page)
  const markup = new XMLSerializer()
    .serializeToString(body)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '\ufffd')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${markup}</foreignObject></svg>`
  const image = new Image()
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await image.decode()

  // Keep long pages within the canvas size supported on mobile browsers.
  const scale = Math.min(2, Math.sqrt(16_000_000 / (width * height)), 16_000 / height)
  const canvas = node('canvas')
  canvas.width = Math.floor(width * scale)
  canvas.height = Math.floor(height * scale)
  const context = canvas.getContext('2d')
  context.fillStyle = getComputedStyle(document.body).backgroundColor
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(Error('无法生成 PNG 图片'))
    }, 'image/png')
  )
}
