import { randomBytes } from 'node:crypto'
import { isCodingUrl } from './session.mjs'

// Runs in the pinned Pi tab. Keep the expression compatible with .cmd launchers.
async function present(id) {
  const signedOut = () => document.documentElement.hasAttribute('data-pi-roam-signed-out');
  if (window !== window.top) return 'skip';
  if (document.readyState === 'loading') {
    await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
  }
  if (!signedOut()) return document.querySelector('[data-coding-session]') ? 'active' : 'skip';
  for (let i = 0; !document.querySelector('.pi-roam-signed-out') && i < 60; i++) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const original = document.querySelector('.pi-roam-signed-out');
  if (!signedOut() || !original) return 'skip';
  document.getElementById('pi-orca-dialog')?.remove();
  const ru = navigator.language.startsWith('ru');
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const add = (parent, tag, text, style) => {
    const node = document.createElement(tag);
    node.textContent = text;
    Object.assign(node.style, style);
    parent.append(node);
    return node;
  };
  const dialog = add(document.body, 'dialog', '', {
    background: dark ? '#202126' : '#fff', color: dark ? '#f4f5fa' : '#17181c',
    margin: 'auto', padding: '26px', width: 'min(420px, 90vw)', border: '0',
    borderRadius: '16px', boxShadow: '0 10px 60px #0003', font: '15px/1.5 system-ui'
  });
  dialog.id = 'pi-orca-dialog';
  dialog.setAttribute('aria-labelledby', 'pi-orca-title');
  add(dialog, 'h2', ru ? 'Войти в Pi Roam' : 'Sign in to Pi Roam',
    { font: '600 23px/1.3 system-ui', margin: '0' }).id = 'pi-orca-title';
  const note = add(dialog, 'p', ru
    ? 'Этот профиль Orca получит права владельца локального Pi Roam. Продолжайте только в личном профиле.'
    : 'This Orca profile will have owner access to your local Pi Roam. Only continue in a personal profile.',
    { margin: '12px 0 22px', opacity: '0.85' });
  const actions = add(dialog, 'div', '', { display: 'flex', gap: '8px', flexWrap: 'wrap' });
  const button = { padding: '11px 14px', borderRadius: '9px', border: '0', cursor: 'pointer', font: '500 14px system-ui' };
  const yes = add(actions, 'button', ru ? 'Войти и открыть сессию' : 'Sign in and open session',
    { ...button, background: '#4d40c9', color: '#fff', flexGrow: '1' });
  yes.id = 'pi-orca-continue';
  const no = add(actions, 'button', ru ? 'Отмена' : 'Cancel',
    { ...button, background: '#8882', color: 'inherit' });
  no.autofocus = true;
  dialog.dataset.request = id;
  dialog.choice = new Promise(resolve => {
    let timer;
    dialog.onclose = () => {
      clearTimeout(timer);
      original.style.removeProperty('visibility');
      dialog.remove();
      resolve('cancel');
    };
    no.onclick = () => dialog.close();
    yes.addEventListener('click', event => {
      if (!event.isTrusted || !signedOut() || !dialog.open) return;
      clearTimeout(timer);
      actions.remove();
      note.textContent = ru ? 'Входим в Pi Roam…' : 'Signing in to Pi Roam…';
      const input = add(dialog, 'input', '', { width: '12em' });
      input.type = 'password';
      input.autocomplete = 'new-password';
      input.id = id;
      input.setAttribute('aria-label', ru ? 'Одноразовая ссылка' : 'One-time sign-in link');
      input.oninput = () => {
        const link = input.value;
        input.value = '';
        if (!signedOut() || !link.startsWith(location.origin + '/_pi-roam/sign-in/owner/#')) return;
        input.remove();
        location.replace(link);
      };
      timer = setTimeout(() => dialog.close(), 15000);
      resolve('confirm');
    });
  });
  dialog.showModal();
  original.style.visibility = 'hidden';
  return ru ? 'offered-ru' : 'offered';
}

export async function offerSignIn(cli, server, page, url, notify = () => {}) {
  const { origin } = server
  if (!page || !isCodingUrl(url, origin)) return
  const id = 'pi-orca-' + randomBytes(16).toString('hex')
  const target = ['--page', page, '--expect-url', url]
  const evaluate = async expression => (await cli(['eval', ...target, '--expression', expression])).result
  const prompt = '(' + present.toString().replace(/\r?\n/g, ' ') + ")('" + id + "')"
  // A signed-in tab may have already resolved /at/w/... to /w/... .
  const shown = await evaluate(prompt).catch(error => {
    if (error.code === 'browser_expected_url_mismatch' || error.code === 'browser_tab_not_found') return 'skip'
    return 'unavailable'
  })
  if (shown !== 'offered' && shown !== 'offered-ru') return shown
  notify('login', shown === 'offered-ru' ? 'ru' : 'en')
  const dialog = "document.querySelector('#pi-orca-dialog[data-request=" + id + "]')"
  // Keep each CLI call bounded. The same prompt and choice survive across calls.
  const wait = "Promise.race([" + dialog + "?.choice,new Promise(r=>setTimeout(()=>r('waiting'),20000))])"
  let choice
  do {
    choice = await evaluate(wait).catch(() => 'cancel')
  } while (choice === 'waiting')
  if (choice !== 'confirm') return 'cancel'
  const ready = "document.documentElement.hasAttribute('data-pi-roam-signed-out') && " +
    dialog + "?.querySelector('#" + id + "') ? 'ready' : 'skip'"
  if (await evaluate(ready).catch(() => 'skip') !== 'ready') return 'cancel'
  try {
    // Keep the one-time link out of argv, the clipboard, plugin storage and status messages.
    notify('signing')
    const link = await server.ownerLink()
    await cli(['fill', ...target, '--selector', '#' + id, '--value-stdin'], link)
    const home = origin + '/?app=pi.home.app'
    await cli(['wait', '--page', page, '--fn', "location.href === '" + home +
      "' && document.readyState !== 'loading' && !document.documentElement.hasAttribute('data-pi-roam-signed-out')",
      '--timeout', '12000'])
    await cli(['goto', '--page', page, '--expect-url', home, '--url', url])
    return 'resumed'
  } catch {
    await evaluate(dialog + '?.close()').catch(() => {})
    return 'failed'
  }
}
