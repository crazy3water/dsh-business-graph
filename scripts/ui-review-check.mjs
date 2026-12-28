/**
 * Drive the review form of the business graph panel.
 *
 * The write is intercepted, so the knowledge base of the project is not
 * changed: the script proves the panel builds the right request.
 *
 * Usage: node scripts/ui-review-check.mjs <url> <out.png>
 */
import { chromium } from 'playwright'

const url = process.argv[2]
const out = process.argv[3] ?? '/tmp/bg-review.png'

const browser = await chromium.launch({
  args: ['--no-sandbox'],
  executablePath: process.env.CHROME_PATH,
})
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
const errors = []
const requests = []

page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text())
})
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))

// Catch the write before it reaches the server.
await page.route('**/api/dsh-business-graph/review', async (route) => {
  const body = route.request().postData()
  requests.push(body)
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      ok: true,
      written: 1,
      failed: 0,
      items: [{ decision: 'test', action: 'confirm', ok: true }],
      warnings: [],
    }),
  })
})

await page.goto(url, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(5000)

// Open the right sidebar.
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

// The business graph tab.
await page.getByText('业务图谱', { exact: true }).first().click()
await page.waitForTimeout(3000)
await page.screenshot({ path: out.replace('.png', '-tab.png') })
console.log('--- after tab ---')
console.log((await page.evaluate(() => document.body.innerText)).slice(-1200))

// An entry that was analysed: it has decision points to judge.
let opened = false
for (const path of ['/analysis', '/api/paper/orders', '/api/paper/overview']) {
  const entry = page.getByText(path, { exact: true }).first()
  if (!(await entry.count())) continue
  await entry.click({ timeout: 10000 }).catch(() => {})
  await page.waitForTimeout(3000)
  if (await page.getByText('这是规则', { exact: true }).count()) {
    console.log(`--- opened ${path} ---`)
    opened = true
    break
  }
}
if (!opened) console.log('!! no entry with decision points was found')
await page.screenshot({ path: out })

const text = await page.evaluate(() => document.body.innerText)
console.log('--- detail body ---')
console.log(text.slice(-2500))

// Judge the first point: this is a rule.
const keep = page.getByText('这是规则', { exact: true }).first()
if (await keep.count()) {
  await keep.click()
  await page.waitForTimeout(800)
  await page.getByPlaceholder('规则名称').first().fill('测试规则')
  await page.getByPlaceholder('规则内容').first().fill('这是一条用于验证表单的规则。')
  await page.waitForTimeout(500)
  await page.screenshot({ path: out.replace('.png', '-filled.png') })

  const submit = page.getByText(/提交本轮/).first()
  console.log('--- submit button ---')
  console.log(await submit.textContent())
  await submit.click()
  await page.waitForTimeout(2500)
  await page.screenshot({ path: out.replace('.png', '-sent.png') })
} else {
  console.log('!! no decision point to judge')
}

console.log('--- intercepted requests ---')
for (const body of requests) console.log(body)
console.log('--- errors ---')
console.log(errors.slice(0, 10).join('\n'))

await browser.close()
