import { existsSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('live-only route families have source equivalents', () => {
  for (const path of ['book.astro','links.astro','pay/index.astro','pay/[...preset].astro','pay/mock-gateway.astro','pay/success.astro','pay/fail.astro','api/pay/create.ts','api/pay/callback.ts','api/booking/free/create.ts','booking/payment-handoff.astro']) {
    assert.ok(existsSync(new URL('../src/pages/'+path, import.meta.url)), path);
  }
});

test('direct-payment validation matches observed bounds and localized input', async () => {
  const {parseDirectPaymentAmount, normalizeIranianMobile, directPaymentPresetUrl} = await import('../src/lib/direct-payment.ts');
  assert.equal(parseDirectPaymentAmount('۲۵۰٬۰۰۰'),250000);
  assert.equal(parseDirectPaymentAmount('١٠٠٠'),1000);
  assert.equal(parseDirectPaymentAmount(100000000),100000000);
  for (const val of [0,999,100000001,NaN,null,'1e6','1000.5','-5000','1000x500']) assert.equal(parseDirectPaymentAmount(val),null);
  assert.equal(normalizeIranianMobile('+۹۸ ۹۱۲ ۳۴۵ ۶۷۸۹'),'09123456789');
  assert.equal(normalizeIranianMobile(''), '');
  assert.equal(normalizeIranianMobile('02112345678'),null);
  const preset = directPaymentPresetUrl(new URL('https://rahmani.dev/pay/5000/demo'), '5000/demo');
  assert.equal(preset.pathname,'/pay');
  assert.equal(preset.searchParams.get('preset_amount'),'5000');
  assert.equal(preset.searchParams.get('preset_description'),'demo');
});
