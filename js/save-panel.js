/* 存档区只处理玩家交互。是否能写入、何时保护旧档，由 save.js 统一判断。 */
(function (g) { 'use strict';
  const LS = g.LS = g.LS || {};
  const errors = {
    other_tab: '其他页面正在使用此存档。本页可体验或导出，进度不会自动写入。如要保存，请关闭其他游戏页面后刷新。',
    conflict: '其他页面已更新或清除了存档。本页已暂停写入，请先导出这里的进度，再刷新读取最新存档。',
    future_version: '这是新版游戏的存档。请保留原文，在对应版本中继续游玩。',
    storage: '无法写入浏览器存储。请检查可用空间和网站权限，先导出这次进度。',
    corrupt: '本机存档无法读取，已保留原文。本次暂时游玩，进度请手动导出。',
    invalid: '存档数据不完整或数值异常，请检查文件。',
    parse: '文本格式有误，请粘贴完整的存档。',
    empty: '请先粘贴存档文本或选择文件。',
    migrate: '存档格式无法转换，请保留原文。',
    no_version: '没有找到存档版本，请检查文本是否完整。',
    locked: '写入已暂停，请先导出当前进度。'
  };
  let issue = null;

  function statusText(r) {
    if (r.recovered) return '已从' + (r.recovered === 'tmp' ? '临时存档' : '备份') + '恢复进度。核对后请点「立即存档」。';
    return errors[r.reason] || '未能保存，请先导出当前进度。';
  }

  function showStatus(result) {
    issue = result && (!result.ok || result.recovered) ? result : null;
    const banner = document.getElementById('save-warning');
    if (banner) {
      banner.hidden = !issue;
      banner.textContent = issue ? statusText(issue) : '';
    }
    const status = document.getElementById('save-health');
    if (status) status.textContent = issue ? statusText(issue) : '每 30 秒自动保存，也会在离开页面时保存。';
  }

  const markup =
    (LS.offlineOnly ? '<p class="settings-note">离线版单独保存进度。移动文件、清理浏览器或更换版本前请下载存档。要接续旧版，请先在旧版导出。</p>' : '') +
    '<p class="settings-note" id="save-health" role="status"></p>' +
    '<div class="save-actions"><button class="btn-primary" id="set-savenow">立即存档</button>' +
    '<button class="icon-btn" id="set-export">导出文本</button>' +
    '<button class="icon-btn" id="set-download">下载存档</button></div>' +
    '<div class="save-actions" id="save-backups"></div>' +
    '<label class="settings-note" for="set-io">存档文本</label>' +
    '<textarea class="set-textarea" id="set-io" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="粘贴存档或选择文件，确认后才会替换进度"></textarea>' +
    '<div class="save-actions"><input type="file" accept=".json,.txt,application/json,text/plain" id="set-file" hidden>' +
    '<button class="icon-btn" id="set-choose">选择文件</button><button class="icon-btn" id="set-import">导入存档</button></div>' +
    '<p id="save-result" role="status" aria-live="polite"></p>' +
    '<div class="danger-zone"><span>清除本机进度和备份</span>' +
    '<button id="btn-reset"><span class="hold-fill"></span>长按 3 秒重置</button></div>';

  function mount(card) {
    const $ = id => card.querySelector('#' + id);
    const text = $('set-io'), status = $('save-result');
    function say(message, failed) {
      status.textContent = message;
      status.classList.toggle('save-error', !!failed);
    }
    function sourceButton(id, name, source) {
      const row = $('save-backups');
      if (!LS.save.getBackup(source).ok) return;
      const btn = document.createElement('button');
      btn.id = id;
      btn.className = 'icon-btn';
      btn.textContent = name;
      btn.addEventListener('click', () => {
        const backup = LS.save.getBackup(source);
        if (!backup.ok) return say('未读取到备份，请检查存储权限。', true);
        text.value = backup.raw;
        text.select();
        say('原文已放入文本框。可复制保留，当前进度未改变。');
      });
      row.appendChild(btn);
    }

    showStatus(issue);
    sourceButton('set-backup', '查看上次备份', 'backup');
    if (issue && !issue.ok) sourceButton('set-original', '查看原存档', 'main');
    sourceButton('set-damaged', '查看异常原文', 'damaged');
    $('set-savenow').addEventListener('click', () => {
      const result = LS.save.save();
      showStatus(result);
      say(result.ok ? '已保存到当前浏览器。' : '存档失败。' + statusText(result), !result.ok);
    });
    $('set-export').addEventListener('click', () => {
      text.value = LS.save.exportToText();
      text.select();
      say('已选中当前存档，可复制保存。');
    });
    $('set-download').addEventListener('click', () => {
      const file = new Blob([LS.save.exportToText()], { type: 'application/json' });
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = '灵山掌门-' + new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-') + '.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      say('已请求下载当前存档，请在下载目录检查文件。');
    });
    const file = $('set-file');
    $('set-choose').addEventListener('click', () => file.click());
    file.addEventListener('change', async () => {
      const input = file.files[0];
      if (!input) return;
      file.value = '';
      if (input.size > 10 * 1024 * 1024) return say('文件超过 10 MB，请确认所选文件是游戏存档。', true);
      try {
        text.value = await input.text();
        say('已读取「' + input.name + '」。请确认后导入。');
      } catch (e) { say('无法读取这个文件。请打开文件后复制文本。', true); }
    });
    $('set-import').addEventListener('click', () => {
      const raw = text.value.trim();
      if (!raw) return say(errors.empty, true);
      const check = LS.save.migrate(raw);
      if (!check.ok) return say('导入失败。' + statusText(check), true);
      const s = check.state;
      const name = s.path === 'xie' ? '魔道' : '正道';
      if (!confirm('导入' + name + '存档并替换当前进度？当前进度会取代上次备份。导入后 AI 动态奇遇默认关闭。')) return;
      const result = LS.save.importFromText(raw, { reload: true });
      if (result.ok) location.reload();
      else say('导入失败。' + statusText(result), true);
    });

    const reset = $('btn-reset');
    let timer;
    function cancel() {
      clearTimeout(timer);
      timer = null;
      reset.classList.remove('holding');
    }
    function start(e) {
      if (timer || (e.type === 'pointerdown' && (e.button !== 0 || e.isPrimary === false))) return;
      if (e.type === 'keydown' && ![' ', 'Enter'].includes(e.key)) return;
      if (e.repeat) return;
      e.preventDefault();
      reset.classList.add('holding');
      timer = setTimeout(() => {
        cancel();
        if (!reset.isConnected || !reset.getClientRects().length || document.hidden) return;
        if (!confirm('确定清除当前浏览器里的进度和备份？这一步无法撤销。')) return;
        const r = LS.save.resetAll();
        if (r.ok) location.reload();
        else say('重置失败。' + statusText(r), true);
      }, 3000);
    }
    reset.addEventListener('pointerdown', start);
    reset.addEventListener('keydown', start);
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel', 'lostpointercapture', 'keyup', 'blur']) {
      reset.addEventListener(ev, cancel);
    }
    return cancel;
  }

  LS.savePanel = { markup, mount, showStatus };
})(window);
