const { cityKey, indexMonth } = require('../../public/calendar');
const cities = require('../../public/cities/cities.json');
const { ValidationError } = require('../http/io');

function calendarRange(today = new Date()) {
  const month = offset => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1)).toISOString().slice(0, 10);
  return { from: month(-3), until: month(25) };
}

function subscriptionEvents(rows) {
  return indexMonth(rows, cities).events.map(event => ({
    ...event,
    organizerKey: event.providerId ? 'provider-' + event.providerId : event.organizer ? 'user-' + event.organizer.id : '',
    organizerName: event.provider?.name || event.organizer?.name || ''
  }));
}

function subscriptionOptions(events) {
  const places = new Map(), organizers = new Map();
  for (const event of events) {
    if (event.filterCity) places.set(cityKey(event.filterCity), event.filterCity);
    if (event.organizerKey) organizers.set(event.organizerKey, event.organizerName);
  }
  return {
    cities: [...places.values()].sort((a, b) => a.localeCompare(b, 'ru')),
    organizers: Array.from(organizers, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'ru'))
  };
}

function filterSubscription(events, query) {
  const places = new Set(query.getAll('city').map(cityKey).filter(Boolean));
  const organizers = new Set(query.getAll('organizer').filter(Boolean));
  if ([...organizers].some(key => !/^(user|provider)-[1-9]\d*$/.test(key))) {
    throw new ValidationError('Invalid calendar organizer');
  }
  return events.filter(event => (!places.size || places.has(cityKey(event.filterCity))) &&
    (!organizers.size || organizers.has(event.organizerKey)));
}

const utc = value => new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const escapeText = value => String(value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
  .replace(/[\\;,]/g, '\\$&').replace(/\r\n?|\n/g, '\\n');

// RFC 5545 measures folded lines in octets, including the continuation space.
function fold(line) {
  let text = '', width = 0;
  for (const character of line) {
    const bytes = Buffer.byteLength(character);
    if (width + bytes > 75) { text += '\r\n '; width = 1; }
    text += character;
    width += bytes;
  }
  return text;
}

function iCalendar(events, origin) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//KT Companion//Events//EN',
    'CALSCALE:GREGORIAN', 'X-WR-CALNAME:KT Companion'];
  for (const event of events) {
    // Automatic events keep the tournament's full address, including the city.
    const includesCity = event.autoCreated && event.city && event.address?.split(/[,;\n]/).some(part =>
      cityKey(part.trim().replace(/^(?:г\.\s*|город\s+)/iu, '')) === cityKey(event.city));
    const location = [...new Set([includesCity ? '' : event.city, event.venue, event.address].filter(Boolean))].join(', ');
    const path = event.tournament?.slug ? '/tournaments/' + encodeURIComponent(event.tournament.slug) : '/tournament#/calendar';
    lines.push('BEGIN:VEVENT', 'UID:calendar-' + event.id + '@ktcompanion.ru',
      'DTSTAMP:' + utc(event.updatedAt), 'LAST-MODIFIED:' + utc(event.updatedAt),
      event.time ? 'DTSTART:' + utc(event.startsAt) : 'DTSTART;VALUE=DATE:' + event.date.replace(/-/g, ''),
      'SUMMARY:' + escapeText(event.name));
    if (location || event.venueMode === 'tts') lines.push('LOCATION:' + escapeText(location || 'Tabletop Simulator'));
    if (event.organizerName) lines.push('DESCRIPTION:' + escapeText(event.organizerName));
    lines.push('URL:' + origin + path, 'END:VEVENT');
  }
  return [...lines, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
}

module.exports = { calendarRange, subscriptionEvents, subscriptionOptions, filterSubscription, iCalendar };
