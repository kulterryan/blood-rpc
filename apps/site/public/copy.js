// Adds a Copy button to every code sample.
for (const block of document.querySelectorAll('.code')) {
  const code = block.querySelector('pre').innerText.trim()
  // In a session sample, only the command is worth pasting.
  const text = code.startsWith('$ ') ? code.split('\n')[0].slice(2) : code
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'copy'
  button.textContent = 'Copy'
  button.addEventListener('click', async () => {
    button.textContent = await navigator.clipboard.writeText(text).then(() => 'Copied', () => 'Copy failed')
    setTimeout(() => (button.textContent = 'Copy'), 1600)
  })
  block.append(button)
}
