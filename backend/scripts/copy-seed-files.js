// Copies the JSON seed files next to the compiled seeders; tsc only emits JavaScript.
const fs = require('fs');
const path = require('path');

const source = path.join(__dirname, '..', 'src', 'database', 'seeds');
const target = path.join(__dirname, '..', 'dist', 'src', 'database', 'seeds');

if (fs.existsSync(target)) {
  for (const name of fs.readdirSync(source)) {
    if (name.endsWith('.json')) {
      fs.copyFileSync(path.join(source, name), path.join(target, name));
    }
  }
}
