import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('../frontend/node_modules/typescript');

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
function loadSource(relativePath, mocks = {}) {
  const filename = path.join(repoRoot, 'frontend/src', relativePath);
  return fs.readFile(filename, 'utf8').then((source) => {
    const compiled = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      fileName: filename,
    }).outputText;
    const module = { exports: {} };
    vm.runInNewContext(compiled, {
      module, exports: module.exports,
      require: (name) => Object.hasOwn(mocks, name) ? mocks[name] : require(name),
      process, console,
      fetch: (...args) => globalThis.fetch(...args),
    }, { filename });
    return module.exports;
  });
}

const policy = await loadSource('lib/commerce-policy.ts');
const seo = await loadSource('lib/product-seo.ts', { '@/lib/commerce-policy': policy });
{
  const product = {
    name: 'A06B-6092-H275#H508',
    sku: 'A06B-6092-H275#H508',
    brand: 'FANUC',
    stock_quantity: 2,
    warranty_period: '12 months',
    meta_description: 'FANUC A06B-6092-H275#H508 FANUC Servo Amplifier / Drive for repair and fast.',
    category: { name: 'FANUC Servo Amplifier / Drive' },
  };
  const type = seo.inferProductTypeLabel(product);
  const name = seo.buildSemanticProductName(product);
  const description = seo.buildProductSeoDescription(product);
  const checks = [
    [type === 'Spindle Amplifier Module', `type: ${type}`],
    [name === 'FANUC A06B-6092-H275#H508 Spindle Amplifier Module', `name: ${name}`],
    [description.includes('Spindle Amplifier Module'), `description type: ${description}`],
    [!description.match(/FANUC.*FANUC/), `description brand dedupe: ${description}`],
    [description.length <= 160, `description length: ${description.length}`],
    [/[.!?]$/.test(description), `description ending: ${description}`],
  ];
  const nonFanucProducts = [
    {
      brand: 'Tamagawa', sku: 'AU7684', name: 'Tamagawa AU7684 MEMS inertial sensor unit',
      category: { name: 'Tamagawa Gyros / IMU' }, stock_quantity: 3, warranty_period: '12 months', meta_description: '',
    },
    {
      brand: 'Siemens', sku: '6ES7315-2AG10-0AB0', name: 'Siemens 6ES7315-2AG10-0AB0 CPU module',
      category: { name: 'Siemens PLC CPU Modules' }, stock_quantity: 1, warranty_period: '12 months', meta_description: '',
    },
    {
      brand: 'Mitsubishi', sku: 'MR-J4-70A', name: 'Mitsubishi MR-J4-70A Servo Amplifier',
      category: { name: 'Mitsubishi Servo Amplifiers' }, stock_quantity: 2, warranty_period: '12 months', meta_description: '',
    },
    {
      brand: 'ABB', sku: 'ACS880-01', name: 'ABB ACS880-01 Variable Frequency Drive',
      category: { name: 'ABB Variable Frequency Drives' }, stock_quantity: 1, warranty_period: '12 months', meta_description: '',
    },
    {
      brand: 'Siemens', sku: 'A06B-6092-TEST', name: 'Siemens A06B-6092-TEST Control Module',
      category: { name: 'Siemens Control Modules' }, stock_quantity: 1, warranty_period: '12 months', meta_description: '',
    },
  ];
  for (const sample of nonFanucProducts) {
    const sampleType = seo.inferProductTypeLabel(sample);
    const sampleName = seo.buildSemanticProductName(sample);
    const sampleDescription = seo.buildProductSeoDescription(sample);
    const sampleKeywords = seo.buildProductSeoKeywords(sample);
    checks.push(
      [sampleType === sample.category.name, `${sample.brand} keeps category: ${sampleType}`],
      [sampleName.startsWith(sample.brand), `${sample.brand} keeps brand name: ${sampleName}`],
      [sampleDescription.startsWith(sample.brand), `${sample.brand} keeps description brand: ${sampleDescription}`],
      [sampleKeywords.includes(sample.brand) && !/FANUC/i.test(sampleKeywords), `${sample.brand} keywords stay isolated: ${sampleKeywords}`],
      [!/Spindle Amplifier Module/i.test([sampleType, sampleName, sampleDescription, sampleKeywords].join(' ')), `${sample.brand} avoids FANUC spindle override`],
    );
  }
  const skuOnlyNonFanuc = {
    brand: 'Siemens', sku: '6ES7-TEST', name: '6ES7-TEST',
    category: { name: 'Siemens PLC Modules' }, stock_quantity: 1, warranty_period: '12 months', meta_description: '',
  };
  checks.push([
    seo.buildSemanticProductName(skuOnlyNonFanuc) === 'Siemens 6ES7-TEST PLC Modules',
    `SKU-only non-FANUC name is deduplicated: ${seo.buildSemanticProductName(skuOnlyNonFanuc)}`,
  ]);
  const failed = checks.filter(([passed]) => !passed);
  if (failed.length > 0) {
    for (const [, message] of failed) console.error(`FAIL ${message}`);
    process.exitCode = 1;
  } else {
    for (const [, message] of checks) console.log(`PASS ${message}`);
  }
}

const originalFetch = globalThis.fetch;
try {
  const server = await loadSource('services/product.server.ts', { react: { cache: (fn) => fn } });
  for (const status of [429, 500, 503]) {
    globalThis.fetch = async () => new Response('{}', { status });
    await assert.rejects(() => server.getProductBySkuCached('TEST-SKU'), new RegExp(`HTTP ${status}`));
    await assert.rejects(() => server.searchFirstProduct('TEST-SKU'), new RegExp(`HTTP ${status}`));
  }
  globalThis.fetch = async () => new Response('{}', { status: 404 });
  assert.equal(await server.getProductBySkuCached('MISSING-SKU'), null);
  globalThis.fetch = async () => Response.json({ success: true, data: { sku: 'TEST-SKU' } });
  assert.equal((await server.getProductBySkuCached('TEST-SKU')).sku, 'TEST-SKU');
  console.log('PASS product loading distinguishes missing products from rate limits and outages');
} finally {
  globalThis.fetch = originalFetch;
}

const markdown = '## Overview\n\nThe **Siemens** `6ES7-TEST` module supports [industrial control](https://example.com).\n- Verified specification';
const plain = seo.stripProductMarkup(markdown);
assert.equal(plain, 'The Siemens 6ES7-TEST module supports industrial control. Verified specification');
const restricted = seo.buildProductSeoDescription({ brand: 'Siemens', sku: 'TEST', name: 'TEST', stock_quantity: 1 }, 160, {
  ...policy.FALLBACK_COMMERCE_POLICY, shipping_destination_countries: 'US,CA',
});
assert.ok(restricted.includes('shipping to US, CA'));
assert.ok(!restricted.includes('worldwide'));
console.log('PASS schema descriptions remove Markdown and fallback shipping follows commerce policy');
