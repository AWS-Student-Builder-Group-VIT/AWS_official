import BLOG_DATA from '../src/data/blogData.js';
import { games } from '../src/pages/gamesRegistry.js';

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function resolveSiteOrigin(req) {
  const configured = (process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;

  const forwardedHost = req.headers?.['x-forwarded-host'];
  const rawHost = Array.isArray(forwardedHost) ? forwardedHost[0] : (forwardedHost || req.get?.('host') || '');
  const host = String(rawHost).split(',')[0].trim();

  const forwardedProto = req.headers?.['x-forwarded-proto'];
  const rawProto = Array.isArray(forwardedProto) ? forwardedProto[0] : (forwardedProto || req.protocol || 'https');
  const proto = String(rawProto).split(',')[0].trim() || 'https';

  if (!host) return 'https://localhost:5173';
  return `${proto}://${host}`;
}

export function buildSitemapEntries() {
  const today = new Date().toISOString().slice(0, 10);

  const staticEntries = [
    { path: '/', changefreq: 'weekly', priority: '1.0', lastmod: today },
    { path: '/quiz', changefreq: 'weekly', priority: '0.7', lastmod: today },
    { path: '/games', changefreq: 'weekly', priority: '0.7', lastmod: today },
  ];

  const blogEntries = BLOG_DATA.map((post) => ({
    path: `/blog/${post.slug}`,
    changefreq: 'monthly',
    priority: '0.8',
    lastmod: today,
  }));

  const gameEntries = games.map((game) => ({
    path: game.path,
    changefreq: 'monthly',
    priority: '0.6',
    lastmod: today,
  }));

  return [...staticEntries, ...blogEntries, ...gameEntries];
}

export function generateSitemapXml(origin) {
  const baseUrl = String(origin || '').replace(/\/+$/, '');
  const entries = buildSitemapEntries();

  const urls = entries
    .map(
      (entry) => `  <url>
    <loc>${escapeXml(`${baseUrl}${entry.path}`)}</loc>
    <lastmod>${entry.lastmod}</lastmod>
    <changefreq>${entry.changefreq}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

export function generateRobotsTxt(origin) {
  const baseUrl = String(origin || '').replace(/\/+$/, '');
  return `User-agent: *
Allow: /
Disallow: /admin
Disallow: /portal
Disallow: /account
Disallow: /login
Disallow: /recruitment
Disallow: /api/

Sitemap: ${baseUrl}/sitemap.xml
`;
}

export function registerSeoRoutes(app) {
  app.get(['/sitemap.xml', '/api/sitemap.xml'], (req, res) => {
    const origin = resolveSiteOrigin(req);
    const xml = generateSitemapXml(origin);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(xml);
  });

  app.get(['/robots.txt', '/api/robots.txt'], (req, res) => {
    const origin = resolveSiteOrigin(req);
    const txt = generateRobotsTxt(origin);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(txt);
  });
}
