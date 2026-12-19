const BRIDGE_URL = 'http://127.0.0.1:8899/youtube';

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type !== 'YT_STATE') return;

  fetch(BRIDGE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(message.payload),
  }).catch(() => {
    // โปรแกรม Node.js ในเครื่องอาจยังไม่ได้เปิดอยู่ — ข้ามไปเงียบๆ
  });
});
