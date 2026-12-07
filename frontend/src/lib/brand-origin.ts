const BRAND_ORIGIN_MAP: Record<string, string> = {
  // Japan
  fanuc: 'Japan',
  gefanuc: 'Japan',
  mitsubishi: 'Japan',
  mitsubishielectric: 'Japan',
  yaskawa: 'Japan',
  omron: 'Japan',
  keyence: 'Japan',
  fujielectric: 'Japan',
  panasonic: 'Japan',
  tamagawa: 'Japan',
  tamagawaseiki: 'Japan',
  yokogawa: 'Japan',
  toshiba: 'Japan',
  hitachi: 'Japan',
  proface: 'Japan',
  smc: 'Japan',
  orientalmotor: 'Japan',
  ckd: 'Japan',
  azbil: 'Japan',
  nachi: 'Japan',
  kawasaki: 'Japan',
  thk: 'Japan',
  nsk: 'Japan',
  idec: 'Japan',
  iai: 'Japan',
  // Germany
  siemens: 'Germany',
  sick: 'Germany',
  boschrexroth: 'Germany',
  rexroth: 'Germany',
  festo: 'Germany',
  phoenixcontact: 'Germany',
  balluff: 'Germany',
  turck: 'Germany',
  lenze: 'Germany',
  leuze: 'Germany',
  ifm: 'Germany',
  beckhoff: 'Germany',
  pepperlfuchs: 'Germany',
  pilz: 'Germany',
  heidenhain: 'Germany',
  seweurodrive: 'Germany',
  wago: 'Germany',
  weidmuller: 'Germany',
  murrelektronik: 'Germany',
  kuka: 'Germany',
  harting: 'Germany',
  schmersal: 'Germany',
  wenglor: 'Germany',
  euchner: 'Germany',
  ebmpapst: 'Germany',
  // United States
  allenbradley: 'United States',
  rockwell: 'United States',
  rockwellautomation: 'United States',
  honeywell: 'United States',
  generalelectric: 'United States',
  ge: 'United States',
  parkerhannifin: 'United States',
  parker: 'United States',
  bentlynevada: 'United States',
  eaton: 'United States',
  cutlerhammer: 'United States',
  vickers: 'United States',
  emerson: 'United States',
  foxboro: 'United States',
  kollmorgen: 'United States',
  moog: 'United States',
  woodward: 'United States',
  triconex: 'United States',
  prosofttechnology: 'United States',
  prosoft: 'United States',
  redlion: 'United States',
  fluke: 'United States',
  banner: 'United States',
  // France
  schneiderelectric: 'France',
  schneider: 'France',
  telemecanique: 'France',
  leroysomer: 'France',
  // Switzerland
  abb: 'Switzerland',
  baumer: 'Switzerland',
  endresshauser: 'Switzerland',
  // Austria
  brindustrialautomation: 'Austria',
  br: 'Austria',
  // Denmark
  danfoss: 'Denmark',
  // Finland
  vacon: 'Finland',
  // UK
  controltechniques: 'United Kingdom',
  eurotherm: 'United Kingdom',
  renishaw: 'United Kingdom',
  norgren: 'United Kingdom',
  // Italy
  gefran: 'Italy',
  datalogic: 'Italy',
  bonfiglioli: 'Italy',
  // Taiwan
  delta: 'Taiwan',
  advantech: 'Taiwan',
  meanwell: 'Taiwan',
  hiwin: 'Taiwan',
  // South Korea
  lselectric: 'South Korea',
  autonics: 'South Korea',
  // China
  huawei: 'China',
  inovance: 'China',
  kinco: 'China',
  leadshine: 'China',
};

function normalizeBrandKey(brand?: string): string {
  return String(brand || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function getBrandOriginCountry(brand?: string): string {
  const key = normalizeBrandKey(brand);
  if (!key) return '';
  return BRAND_ORIGIN_MAP[key] || '';
}

export function resolveBrandOriginCountry(originCountry?: string, brand?: string): string {
  const current = String(originCountry || '').trim();
  const brandOrigin = getBrandOriginCountry(brand);
  if (!brandOrigin) return current;
  if (!current || current.toLowerCase() === 'china') {
    return brandOrigin;
  }
  return current;
}
