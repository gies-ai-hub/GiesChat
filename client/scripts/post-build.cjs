const fs = require('fs-extra');

async function postBuild() {
  try {
    await fs.copy('public/assets', 'dist/assets');
    await fs.copy('public/robots.txt', 'dist/robots.txt');
    // Import from Canvas: the bookmark loads canvas-import.js; Send opens the relay page.
    for (const file of ['canvas-import.js', 'canvas-relay.html', 'canvas-relay.js']) {
      await fs.copy(`public/${file}`, `dist/${file}`);
    }
    console.log('✅ PWA icons and robots.txt copied successfully. Glob pattern warnings resolved.');
  } catch (err) {
    console.error('❌ Error copying files:', err);
    process.exit(1);
  }
}

postBuild();
