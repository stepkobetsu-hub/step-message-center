const form = document.querySelector('form');
const status = document.querySelector('#status');
const transaction = location.hash.slice(1);
const workerOrigin = 'https://step-nonarrival.stepkobetsu.workers.dev';

form.addEventListener('submit', event => {
  event.preventDefault();
  let session;
  try {
    session = JSON.parse(localStorage.getItem('stepStaffAppAuth') || 'null')?.systemPortalSessionToken;
  } catch {}
  if (typeof session !== 'string' || !session) {
    status.textContent = '先に STEP スタッフポータルでログインしてください。';
    return;
  }
  window.opener.postMessage({type: 'step-oauth-approved', transaction, session}, workerOrigin);
  status.textContent = '承認しました。元の STEP 接続タブで結果を確認してください。';
});

if (window.top === window.self && window.opener && /^[A-Za-z0-9_-]{40,4096}$/.test(transaction)) {
  history.replaceState(null, '', location.pathname);
  form.querySelector('button').disabled = false;
} else {
  status.textContent = 'ChatGPT のプラグインから接続をやり直してください。';
}
