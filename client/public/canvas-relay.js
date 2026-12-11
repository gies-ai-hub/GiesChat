/* Relay window opened by the Canvas bookmark script. Takes the files it posts and hands them to the
   open GiesChat tab over a BroadcastChannel, then reports back to Canvas. */
(function () {
  'use strict';

  const CANVAS_ORIGINS = ['https://canvas.illinois.edu'];
  const FAKE_CANVAS = 'http://localhost:3092'; // scripts/fake-canvas.js, trusted only on a localhost relay
  const CHANNEL = 'gieschat-canvas-import';
  const ACK_TIMEOUT_MS = 3000;
  const MESSAGES = {
    relayReady: 'gieschat-canvas-relay-ready',
    files: 'gieschat-canvas-files',
    result: 'gieschat-canvas-result',
  };

  function isCanvasOrigin(origin, relayHost) {
    return CANVAS_ORIGINS.includes(origin) || (relayHost === 'localhost' && origin === FAKE_CANVAS);
  }

  function relay() {
    const msg = document.getElementById('msg');
    const opener = window.opener;
    if (!opener) {
      msg.textContent = 'Open this from the Send to GiesChat button in Canvas.';
      return;
    }
    msg.textContent = 'Waiting for files from Canvas…';
    const host = location.hostname;
    const onFiles = (event) => {
      const data = event.data || {};
      if (
        !isCanvasOrigin(event.origin, host) ||
        event.source !== opener ||
        data.type !== MESSAGES.files
      ) {
        return;
      }
      window.removeEventListener('message', onFiles);
      const { course, files } = data;
      document.title = `Sending ${files.length} items to GiesChat`;
      msg.textContent = document.title + '…';
      const id = crypto.randomUUID();
      const channel = new BroadcastChannel(CHANNEL);
      let timer = null;
      const finish = (reply) => {
        clearTimeout(timer);
        channel.close();
        opener.postMessage(reply, event.origin);
        window.close();
      };
      timer = setTimeout(
        () => finish({ type: MESSAGES.result, ok: false, reason: 'no-listener' }),
        ACK_TIMEOUT_MS,
      );
      channel.onmessage = (e) => {
        if (!e.data || e.data.type !== 'result' || e.data.id !== id) {
          return;
        }
        finish({ ...e.data, type: MESSAGES.result, ok: true });
      };
      channel.postMessage({ type: 'files', id, course, files });
    };
    window.addEventListener('message', onFiles);
    [...CANVAS_ORIGINS, FAKE_CANVAS]
      .filter((origin) => isCanvasOrigin(origin, host))
      .forEach((origin) => opener.postMessage({ type: MESSAGES.relayReady }, origin));
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { CANVAS_ORIGINS, CHANNEL, ACK_TIMEOUT_MS, isCanvasOrigin, relay };
  } else {
    relay();
  }
})();
