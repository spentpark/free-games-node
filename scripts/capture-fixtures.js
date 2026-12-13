/**
 * Descarga respuestas reales de las fuentes y genera fixtures recortados para
 * las pruebas unitarias. No forma parte del runtime de la aplicación.
 *
 * Uso: npm run fixtures
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = path.join(ROOT, 'tests', 'fixtures');

const URLS = {
  epic: 'https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=US',
  steam:
    'https://store.steampowered.com/search/results/?query&start=0&count=100&sort_by=Price_ASC&specials=1&infinite=1&maxprice=free&cc=us&l=en',
  gog: 'https://catalog.gog.com/v1/catalog?limit=48&tags=freegame&productType=in:game&countryCode=US&locale=en-US',
  ubisoft: 'https://store.ubi.com/us/free-games/?start=0&sz=24&format=ajax',
  microsoft:
    'https://storeedgefd.dsx.mp.microsoft.com/v9.0/search?appVersion=22203.1401.2.0&market=US&locale=en-US&deviceFamily=Windows.Desktop&query=free%20game',
  gamerpower: 'https://www.gamerpower.com/api/giveaways?platform=ps4',
  amazon: 'https://feed.eikowagenknecht.com/lootscraper_amazon_game.xml',
};

async function fetchText(url) {
  const response = await fetch(url, {
    headers: { 'user-agent': 'free-games-node-fixtures/1.0' },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} al descargar ${url}`);
  }
  return response.text();
}

function saveJson(name, value) {
  return writeFile(path.join(FIXTURES, name), `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function saveText(name, value) {
  return writeFile(path.join(FIXTURES, name), `${value.trim()}\n`, 'utf8');
}

function epicFixture(payload) {
  const elements = payload?.data?.Catalog?.searchStore?.elements ?? [];
  return {
    data: {
      Catalog: {
        searchStore: {
          elements: elements.map((element) => ({
            title: element.title,
            id: element.id,
            description: element.description,
            productSlug: element.productSlug,
            urlSlug: element.urlSlug,
            keyImages: element.keyImages,
            price: element.price,
            promotions: element.promotions,
          })),
        },
      },
    },
  };
}

function steamFixture(payload) {
  const html = payload?.results_html ?? '';
  const rowStarts = [...html.matchAll(/<a href="https:\/\/store\.steampowered\.com\/app\//g)].map(
    (match) => match.index,
  );
  const rows = rowStarts.slice(0, 4).map((start, index) => {
    const end = rowStarts[index + 1] ?? html.length;
    return html.slice(start, end);
  });
  return { success: payload?.success ?? 1, results_html: rows.join('\n') };
}

function gogFixture(payload) {
  const products = (payload?.products ?? []).slice(0, 4).map((product) => ({
    id: product.id,
    title: product.title,
    storeLink: product.storeLink,
    coverHorizontal: product.coverHorizontal,
    coverVertical: product.coverVertical,
    price: product.price,
    releaseDate: product.releaseDate,
    productType: product.productType,
    developers: product.developers,
    publishers: product.publishers,
  }));
  return {
    pages: payload?.pages ?? 1,
    productCount: payload?.productCount ?? products.length,
    products,
  };
}

function ubisoftFixture(html) {
  const starts = [...html.matchAll(/class="product-tile[^"]*"/g)]
    .map((match) => html.lastIndexOf('<div', match.index))
    .filter((index) => index >= 0);
  const tiles = starts.slice(0, 3).map((start, index) => {
    const end = starts[index + 1] ?? html.length;
    return html.slice(start, end);
  });
  return `<div class="product-grid-container">\n${tiles.join('\n')}\n</div>`;
}

function microsoftFixture(payload) {
  const results = payload?.Payload?.SearchResults ?? [];
  const selected = results.slice(0, 6).map((card) => ({
    ProductId: card.ProductId,
    Title: card.Title,
    ProductFamilyName: card.ProductFamilyName,
    Price: card.Price,
    DisplayPrice: card.DisplayPrice,
    LongDescription: String(card.LongDescription ?? '').slice(0, 1200),
    Images: card.Images,
    PublisherName: card.PublisherName,
    ReleaseDate: card.ReleaseDate,
    Categories: card.Categories,
    TypeTag: card.TypeTag,
  }));
  return { Payload: { SearchResults: selected } };
}

function amazonFixture(xml) {
  const firstEntry = xml.indexOf('<entry>');
  const header = firstEntry >= 0 ? xml.slice(0, firstEntry) : xml;
  const entries = [...xml.matchAll(/<entry>[\s\S]*?<\/entry>/g)].slice(0, 2).map((match) => match[0]);
  return `${header}${entries.join('\n')}\n</feed>`;
}

async function main() {
  await mkdir(FIXTURES, { recursive: true });

  const epic = JSON.parse(await fetchText(URLS.epic));
  await saveJson('epic.json', epicFixture(epic));

  const steam = JSON.parse(await fetchText(URLS.steam));
  await saveJson('steam.json', steamFixture(steam));

  const gog = JSON.parse(await fetchText(URLS.gog));
  await saveJson('gog.json', gogFixture(gog));

  await saveText('ubisoft.html', ubisoftFixture(await fetchText(URLS.ubisoft)));

  const microsoft = JSON.parse(await fetchText(URLS.microsoft));
  await saveJson('microsoft.json', microsoftFixture(microsoft));

  const gamerpower = JSON.parse(await fetchText(URLS.gamerpower));
  await saveJson('gamerpower.json', Array.isArray(gamerpower) ? gamerpower.slice(0, 3) : gamerpower);

  await saveText('amazon.xml', amazonFixture(await fetchText(URLS.amazon)));

  console.log(`Fixtures actualizados en ${FIXTURES}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
