const form=document.querySelector('form');
const status=document.querySelector('#status');
const transaction=location.hash.slice(1);
if (window.top === window.self && /^[A-Za-z0-9_-]{40,4096}$/.test(transaction)) {
  history.replaceState(null,'',location.pathname);
  form.elements.transaction.value=transaction;
  form.querySelector('button').disabled=false;
  form.addEventListener('submit',event=>{
    let session;
    try { session=JSON.parse(localStorage.getItem('stepStaffAppAuth') || 'null')?.systemPortalSessionToken; }
    catch {}
    if (typeof session !== 'string' || !session) {
      event.preventDefault();
      status.textContent='先に STEP スタッフポータルでログインしてください。';
    } else {
      form.elements.session.value=session;
    }
  });
} else {
  status.textContent='ChatGPT のプラグインから接続をやり直してください。';
}
