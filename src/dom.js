export const $ = (selector) => document.querySelector(selector)

export const el = (tag, { className, text, href } = {}, children = []) => {
  const node = document.createElement(tag)

  if (className) node.className = className
  if (text !== undefined) node.textContent = text

  if (href) {
    node.href = href
    node.target = '_blank'
    node.rel = 'noopener noreferrer'
  }

  node.append(...children)

  return node
}

export const button = (text, onClick) => {
  const node = el('button', { text })

  node.type = 'button'
  node.addEventListener('click', onClick)

  return node
}

export const infoTable = (rows) => {
  const body = rows.map(([label, value, className]) => el('tr', {}, [
    el('th', { text: label }),
    el('td', { className }, [value])
  ]))

  return el('table', {}, [el('tbody', {}, body)])
}

export const setStatus = (selector, text, kind = '') => {
  const node = $(selector)

  node.textContent = text
  node.className = `status ${ kind }`
}

export const showPreview = (input, preview) => {
  const [file] = input.files

  if (preview.src.startsWith('blob:')) URL.revokeObjectURL(preview.src)

  preview.hidden = !file
  if (file) preview.src = URL.createObjectURL(file)
  else preview.removeAttribute('src')
}

export const stored = (name) => {
  try {
    return localStorage.getItem(name)
  } catch {
    return null
  }
}

export const store = (name, value) => {
  try {
    if (value) localStorage.setItem(name, value)
    else localStorage.removeItem(name)
  } catch {}
}
