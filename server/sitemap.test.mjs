import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSitemapEntries,
  generateRobotsTxt,
  generateSitemapXml,
  resolveSiteOrigin,
} from './sitemap.js';

test('sitemap includes home, blog posts, quiz, and all arcade games without admin/private paths', () => {
  const entries = buildSitemapEntries();
  const paths = entries.map((e) => e.path);

  assert.ok(paths.includes('/'));
  assert.ok(paths.includes('/blog/aws-bedrock'));
  assert.ok(paths.includes('/blog/aws-lambda'));
  assert.ok(paths.includes('/blog/predictive-analytics'));
  assert.ok(paths.includes('/blog/google-maps-traffic'));
  assert.ok(paths.includes('/quiz'));
  assert.ok(paths.includes('/games'));
  assert.ok(paths.includes('/games/flappy-bird'));

  assert.ok(!paths.some((p) => p.startsWith('/admin')));
  assert.ok(!paths.includes('/portal'));
  assert.ok(!paths.includes('/account'));
  assert.ok(!paths.includes('/login'));

  const xml = generateSitemapXml('https://aws-vit.vercel.app');
  assert.match(xml, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(xml, /<loc>https:\/\/aws-vit\.vercel\.app\/blog\/aws-bedrock<\/loc>/);
});

test('robots.txt disallows private routes and links to sitemap.xml', () => {
  const robots = generateRobotsTxt('https://aws-vit.vercel.app');
  assert.match(robots, /Disallow: \/admin/);
  assert.match(robots, /Disallow: \/portal/);
  assert.match(robots, /Sitemap: https:\/\/aws-vit\.vercel\.app\/sitemap\.xml/);
});

test('resolveSiteOrigin prefers SITE_URL env or forwarded host headers', () => {
  const prev = process.env.SITE_URL;
  try {
    delete process.env.SITE_URL;
    assert.equal(
      resolveSiteOrigin({
        headers: { 'x-forwarded-host': 'awssbgvit.in', 'x-forwarded-proto': 'https' },
      }),
      'https://awssbgvit.in'
    );

    process.env.SITE_URL = 'https://custom.example.com/';
    assert.equal(resolveSiteOrigin({ headers: {} }), 'https://custom.example.com');
  } finally {
    if (prev === undefined) delete process.env.SITE_URL;
    else process.env.SITE_URL = prev;
  }
});
