const YAML = require('yaml');
let text = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { text += chunk; });
process.stdin.on('end', () => {
  try {
    const map = YAML.parse(text);
    if (!Array.isArray(map?.beats) || !map.beats.every(b => Array.isArray(b.shotIds) && b.shotIds.every(s => typeof s === 'string'))) throw new Error('invalid beat map');
    process.stdout.write(JSON.stringify(map.beats.flatMap(b => b.shotIds)));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
});
