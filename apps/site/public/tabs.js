// Turns the benchmark charts into one tab per scenario.
const charts = document.querySelector('.charts')
if (charts) {
  const figures = [...charts.querySelectorAll('.chart')]
  if (figures.length) {
    const list = document.createElement('div')
    list.className = 'chart-tabs'
    list.setAttribute('role', 'tablist')
    list.setAttribute('aria-label', 'Benchmark scenario')
    charts.before(list)

    const tabs = figures.map((figure, index) => {
      const label = figure.querySelector('figcaption b')?.textContent.trim() || `Scenario ${index + 1}`
      const tab = document.createElement('button')
      tab.type = 'button'
      tab.className = 'chart-tab'
      tab.id = `bench-tab-${index}`
      tab.setAttribute('role', 'tab')
      tab.setAttribute('aria-controls', `bench-panel-${index}`)
      tab.textContent = label
      figure.id = `bench-panel-${index}`
      figure.setAttribute('role', 'tabpanel')
      figure.setAttribute('aria-labelledby', tab.id)
      figure.tabIndex = 0
      figure.hidden = index !== 0
      tab.addEventListener('click', () => select(index))
      tab.addEventListener('keydown', (event) => {
        let next = null
        if (event.key === 'ArrowRight') next = (index + 1) % tabs.length
        else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length
        else if (event.key === 'Home') next = 0
        else if (event.key === 'End') next = tabs.length - 1
        if (next === null) return
        event.preventDefault()
        select(next)
        tabs[next].focus()
      })
      list.append(tab)
      return tab
    })

    function select(index) {
      tabs.forEach((tab, i) => {
        const active = i === index
        tab.setAttribute('aria-selected', active ? 'true' : 'false')
        tab.tabIndex = active ? 0 : -1
        figures[i].hidden = !active
      })
    }

    select(0)
    charts.classList.add('tabs')
  }
}
