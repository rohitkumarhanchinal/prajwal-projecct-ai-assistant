'use strict';

const https = require('https');
const http = require('http');

/**
 * Helper to perform an HTTP/HTTPS GET request
 */
function fetchJson(urlStr, headers = {}, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(urlStr);
    } catch (err) {
      return reject(new Error('Invalid URL: ' + err.message));
    }

    const isHttps = url.protocol === 'https:';
    const client = isHttps ? https : http;

    const options = {
      hostname: url.hostname,
      port: url.port || (isHttps ? 443 : 80),
      path: url.pathname + url.search,
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) JARVIS-Assistant/2.0',
        Accept: 'application/json',
        ...headers,
      },
      timeout: timeoutMs,
    };

    const req = client.request(options, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => {
        data += chunk;
        if (data.length > 2_000_000) {
          req.destroy(new Error('Response too large.'));
        }
      });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          resolve({ status: res.statusCode, data: parsed, raw: data });
        } catch {
          resolve({ status: res.statusCode, data: null, raw: data });
        }
      });
    });

    req.on('timeout', () => req.destroy(new Error('Request timed out.')));
    req.on('error', err => reject(err));
    req.end();
  });
}

// ----------------- Safe Math Evaluator (No eval) -----------------

function safeCalculate(expression) {
  if (typeof expression !== 'string' || !expression.trim()) {
    throw new Error('Please enter a mathematical expression.');
  }

  const clean = expression
    .trim()
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/\^/g, '**');

  if (clean.length > 100) {
    throw new Error('Expression is too long.');
  }

  // Tokenize
  const tokenRegex = /\s*([0-9]+(?:\.[0-9]+)?|\*\*|[+\-*/%()]|[a-zA-Z_]+)\s*/g;
  const tokens = [];
  let match;
  let lastIndex = 0;

  while ((match = tokenRegex.exec(clean)) !== null) {
    if (match.index !== lastIndex) {
      throw new Error(`Unexpected character at position ${lastIndex}`);
    }
    tokens.push(match[1]);
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex !== clean.length) {
    throw new Error('Invalid mathematical expression.');
  }

  if (tokens.length === 0) {
    throw new Error('Empty expression.');
  }

  // Recursive descent parser
  let pos = 0;

  function peek() {
    return tokens[pos];
  }

  function consume(expected) {
    const token = tokens[pos];
    if (expected && token !== expected) {
      throw new Error(`Expected '${expected}' but got '${token || 'EOF'}'`);
    }
    pos++;
    return token;
  }

  // Expression: Term (( '+' | '-' ) Term)*
  function parseExpression() {
    let result = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const right = parseTerm();
      if (op === '+') result += right;
      else result -= right;
    }
    return result;
  }

  // Term: Factor (( '*' | '/' | '%' ) Factor)*
  function parseTerm() {
    let result = parseExponent();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = consume();
      const right = parseExponent();
      if (op === '*') {
        result *= right;
      } else if (op === '/') {
        if (right === 0) throw new Error('Division by zero is not allowed.');
        result /= right;
      } else if (op === '%') {
        if (right === 0) throw new Error('Modulo by zero is not allowed.');
        result %= right;
      }
    }
    return result;
  }

  // Exponent: Factor ('**' Exponent)?
  function parseExponent() {
    let result = parseFactor();
    if (peek() === '**') {
      consume('**');
      const right = parseExponent();
      if (Math.abs(right) > 20) throw new Error('Exponent value too large (maximum allowed is 20).');
      result = Math.pow(result, right);
    }
    return result;
  }

  // Factor: Unary | Primary
  function parseFactor() {
    if (peek() === '+') {
      consume('+');
      return parseFactor();
    }
    if (peek() === '-') {
      consume('-');
      return -parseFactor();
    }
    return parsePrimary();
  }

  // Primary: Number | '(' Expression ')'
  function parsePrimary() {
    const token = peek();
    if (!token) throw new Error('Unexpected end of expression.');

    if (token === '(') {
      consume('(');
      const result = parseExpression();
      consume(')');
      return result;
    }

    if (/^[0-9]+(?:\.[0-9]+)?$/.test(token)) {
      consume();
      return parseFloat(token);
    }

    throw new Error(`Unsupported token or identifier: '${token}'`);
  }

  const value = parseExpression();
  if (pos < tokens.length) {
    throw new Error(`Unexpected token '${tokens[pos]}' after valid expression.`);
  }

  if (!Number.isFinite(value)) {
    throw new Error('Result is not a finite number.');
  }

  // Format cleanly (avoid floating point noise like 0.1 + 0.2 = 0.30000000000000004)
  const rounded = Math.round(value * 1e10) / 1e10;
  return String(rounded);
}

// ----------------- Weather Tool (Open-Meteo) -----------------

const WEATHER_CODES = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Foggy',
  48: 'Depositing rime fog',
  51: 'Light drizzle',
  53: 'Moderate drizzle',
  55: 'Dense drizzle',
  61: 'Slight rain',
  63: 'Moderate rain',
  65: 'Heavy rain',
  71: 'Slight snowfall',
  73: 'Moderate snowfall',
  75: 'Heavy snowfall',
  80: 'Slight rain showers',
  81: 'Moderate rain showers',
  82: 'Violent rain showers',
  95: 'Thunderstorm',
};

async function getWeather(city) {
  if (!city || typeof city !== 'string' || !city.trim()) {
    throw new Error('Please enter a city or location name.');
  }

  const query = city.trim();
  const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=1&language=en&format=json`;

  const geoRes = await fetchJson(geoUrl);
  if (geoRes.status !== 200 || !geoRes.data || !Array.isArray(geoRes.data.results) || geoRes.data.results.length === 0) {
    throw new Error(`Could not find weather data for "${query}". Please check the spelling.`);
  }

  const place = geoRes.data.results[0];
  const { latitude, longitude, name, country, admin1 } = place;

  const forecastUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
    '&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m' +
    '&timezone=auto';

  const forecastRes = await fetchJson(forecastUrl);
  if (forecastRes.status !== 200 || !forecastRes.data || !forecastRes.data.current) {
    throw new Error(`Weather service is temporarily unavailable for ${name}.`);
  }

  const current = forecastRes.data.current;
  const condition = WEATHER_CODES[current.weather_code] || 'Current conditions';

  const placeLabel = [name, admin1, country].filter(Boolean).join(', ');

  return {
    place: placeLabel,
    current: {
      temperature_2m: current.temperature_2m,
      apparent_temperature: current.apparent_temperature,
      relative_humidity_2m: current.relative_humidity_2m,
      wind_speed_10m: current.wind_speed_10m,
      condition,
      weather_code: current.weather_code,
    },
  };
}

// ----------------- Web Search Tool -----------------

async function searchWeb(query) {
  if (!query || typeof query !== 'string' || !query.trim()) {
    throw new Error('Please enter a search query.');
  }

  const cleanQuery = query.trim().slice(0, 200);
  const items = [];

  // Try DuckDuckGo Instant Answer API first
  const ddgUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(cleanQuery)}&format=json&no_html=1&skip_disambig=1`;
  try {
    const res = await fetchJson(ddgUrl);
    if (res.status === 200 && res.data) {
      if (res.data.AbstractText) {
        items.push({
          title: res.data.Heading || cleanQuery,
          text: res.data.AbstractText,
          url: res.data.AbstractURL || '',
        });
      }
      if (Array.isArray(res.data.RelatedTopics)) {
        for (const topic of res.data.RelatedTopics) {
          if (topic && topic.Text) {
            items.push({
              title: topic.Text.split(' - ')[0] || 'Reference',
              text: topic.Text,
              url: topic.FirstURL || '',
            });
          }
          if (items.length >= 5) break;
        }
      }
    }
  } catch (err) {
    console.warn('[Tools] DDG query error:', err.message);
  }

  // Fallback to Wikipedia API if DDG returned no direct abstract
  if (items.length === 0) {
    try {
      const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQuery)}&format=json&utf8=`;
      const wikiRes = await fetchJson(wikiUrl);
      if (wikiRes.status === 200 && wikiRes.data?.query?.search) {
        for (const hit of wikiRes.data.query.search.slice(0, 5)) {
          const cleanSnippet = (hit.snippet || '')
            .replace(/<span class="searchmatch">/g, '')
            .replace(/<\/span>/g, '')
            .replace(/&quot;/g, '"');
          items.push({
            title: hit.title,
            text: cleanSnippet,
            url: `https://en.wikipedia.org/wiki/${encodeURIComponent(hit.title.replace(/ /g, '_'))}`,
          });
        }
      }
    } catch (err) {
      console.warn('[Tools] Wiki query error:', err.message);
    }
  }

  return {
    query: cleanQuery,
    results: items,
  };
}

// ----------------- Open App Tool (Web Deployment Notice) -----------------

function getOpenAppNotice(requestedApp) {
  return {
    disabled: true,
    feature: 'open_app',
    requested: requestedApp || 'Application',
    message: 'Desktop Application Launching is disabled in Web Deployment mode.',
    reason:
      'Web browsers execute within a strict security sandbox that isolates websites from the client operating system. ' +
      'A normal website cannot launch local binaries (such as calc.exe or notepad.exe) on visitors’ computers. ' +
      'To use native Windows application launching, run JARVIS locally as a desktop app.',
  };
}

module.exports = {
  safeCalculate,
  getWeather,
  searchWeb,
  getOpenAppNotice,
};
