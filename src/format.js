const { timezone } = require('./config');
const make = o => new Intl.DateTimeFormat('en-GB', { timeZone: timezone, ...o });
const day = make({ day: 'numeric', month: 'short', year: 'numeric' }), full = make({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const iso = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
module.exports = {
  day: d => d ? day.format(new Date(d)) : '', time: d => full.format(new Date(d)), today: () => iso.format(new Date()), plural,
  /** 5.4 hours -> "5 hours"; 61 hours -> "2.5 days" */
  hours: h => h == null ? 'None yet' : h < 1 ? 'Under 1 hour' : h < 48 ? plural(Math.round(h), 'hour') : `${Math.round(h / 24 * 10) / 10} days`
};
