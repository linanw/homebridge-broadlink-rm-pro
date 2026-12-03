const { isIP } = require('net');

function ip(value) {
  return typeof value === 'string' && isIP(value) && !['0.0.0.0', '::', '255.255.255.255'].includes(value) ? value : '';
}

function mac(value) {
  if (typeof value !== 'string' || !/^(?:[a-f0-9]{12}|(?:[a-f0-9]{2}:){5}[a-f0-9]{2}|(?:[a-f0-9]{2}-){5}[a-f0-9]{2})$/i.test(value)) {return '';}
  const hex = value.replace(/[:-]/g, '').toUpperCase();
  return hex === '000000000000' || hex === 'FFFFFFFFFFFF' ? '' : hex.match(/../g).join(':');
}

module.exports = {ip, mac};
