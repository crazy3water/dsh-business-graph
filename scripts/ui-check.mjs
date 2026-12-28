/**
 * Open the DSH web UI in a browser and look at the business graph panel.
 *
 * Usage: node scripts/ui-check.mjs <url> <out-prefix>
 */
import { chromium } from 'playwright'

const url = process.argv[2]
const prefix = process.argv[3] ?? '/tmp/bg-ui'

const browser = await chromium.launch({
  args: ['--no-sandbox'],
  executablePath: process.env.CHROME_PATH,
})
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
const errors = []
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text())
})
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))

await page.goto(url, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(5000)

// Open the right sidebar: the toggle sits at the far top right.
const toggles = page.locator('button, [role="button"]')
const count = await toggles.count()
for (let index = 0; index < count; index += 1) {
  const button = toggles.nth(index)
  const box = await button.boundingBox().catch(() => null)
  if (box && box.x > 1500 && box.y < 80) {
    await button.click().catch(() => {})
    break
  }
}
await page.waitForTimeout(1500)

async function clickText(label, index = 0) {
  const target = page.getByText(label, { exact: true }).nth(index)
  if (!(await target.count())) {
    console.log(`!! no element with text ${label}`)
    return false
  }
  await target.click().catch((error) => console.log(`click failed: ${error.message}`))
  await page.waitForTimeout(2500)
  return true
}

// The business graph tab.
await clickText('业务图谱', 0)

// The coverage view.
if (await clickText('覆盖率')) {
  await page.screenshot({ path: `${prefix}-coverage.png` })
  console.log('--- coverage body ---')
  console.log((await page.evaluate(() => document.body.innerText)).slice(-2500))
}

// Back to the graph, then open an entry to see the review form.
await clickText('业务图谱', 0)
const entry = page.getByText('/api/analysis', { exact: false }).first()
if (await entry.count()) {
  await entry.click().catch(() => {})
  await page.waitForTimeout(3000)
  await page.screenshot({ path: `${prefix}-entry.png` })
  console.log('--- entry body ---')
  console.log((await page.evaluate(() => document.body.innerText)).slice(-3000))
}

console.log('--- errors ---')
console.log(errors.slice(0, 20).join('\n'))

await browser.close()
