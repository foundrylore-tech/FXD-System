(function (global) {
  'use strict';
  const {key, currencies, formats, evaluate, validate, load} = global.FXD;
  const examples = [
    { at: '2024-09-20T14:00', text: 'AUD +1/-1 +1 +3\nCAD +1/-3 -3 +1/-2\nEUR +2/-1 +1/-1 +1/-2\nGBP +2/-1 +3 +3\nJPY +5 0 -5\nNZD +1 0 +1\nUSD -6 -1 0' },
    { at: '2025-01-20T11:00', text: 'AUD -3 +1 +1\nCAD +2/-1 -1 -4\nEUR +1/-1 +1/-1 +1\nGBP -1 -4 0\nJPY +2 +5 0\nNZD -4 +1/-1 +1\nUSD +5 -1 +1' }
  ];
  const instructions = {
    final: 'Select all seven FINAL values from the same snapshot. Timeframes require a full scorecard.',
    card: 'Paste seven currency rows in D1, H4, H1 order. Mixed counts stay separate. Telegram labels are accepted.',
    votes: 'Paste 21 pairs. Enter the base vote for D1, H4 and H1. Above +1, inside 0, below -1.',
    boxes: 'Paste 21 rows. Pair, H1 price, then high/low for M2, M3, W2, W3, D2, D3. Or give combined monthly, weekly and daily high/low. No headers.'
  };
  const placeholders = {card:'AUD +1/-1 +1 +3\nCAD +1/-3 -3 +1/-2', votes:'AUDCAD 0 +1 +1\nAUDJPY -1 0 +1', boxes:'AUDCAD,0.9100,0.9400,0.9000,0.9200,0.8900,0.9150,0.9080'};
  const names = ['FINAL', 'Scorecard', 'Pair votes', 'Box levels'];
  const signed = x => x > 0 ? '+' + x : String(x);
  const label = r => r.up && r.down ? '+' + r.up + '/-' + r.down : signed(r.up - r.down);
  const direction = d => d === 'LONG' ? 'BUY' : 'SELL';
  const stamp = s => s.at.replace('T',' ') + ' PH · ' + s.feed;
  const tone = n => n === 'i' ? 'invalid' : n >= 4 ? 'up' : n <= -4 ? 'down' : '';
  const hour = () => new Date(Date.now()+8*3600000).toISOString().slice(0,13)+':00';

  function mount(root, legacy, openRisk) {
    const $ = id => root.querySelector('#fx-' + id);
    const options = ['i',6,5,4,3,2,1,0,-1,-2,-3,-4,-5,-6].map(n =>
      '<option value="'+n+'">'+(n === 'i' ? 'Invalid' : signed(n))+'</option>').join('');
    root.innerHTML = `
      <div class="fx-bar">
        <div class="fx-switch"><button id="fx-main">FXD scores</button><button id="fx-old">Legacy matrix</button></div>
        <span id="fx-source"></span>
      </div>
      <p role="alert" id="fx-error" hidden></p>
      <section id="fx-mainView">
        <div class="fx-bar fx-heading"><div><h2>Currency strength</h2><span>Manual snapshots · No live feed</span></div>
          <label>Min gap <select id="fx-gap">${Array.from({length:8},(_,i)=>'<option>'+ (i+5)+'</option>').join('')}</select></label>
        </div>
        <div class="fx-grid">
          <section class="fx-card">
            <div class="fx-bar"><strong id="fx-label"></strong><button class="link" id="fx-new">New snapshot</button></div>
            <div id="fx-editor">
              <div class="fx-meta">
                <label>H1 close · Manila<input id="fx-at" type="datetime-local" step="3600" required></label>
                <label>Data feed<input id="fx-feed" maxlength="32" placeholder="OANDA"></label>
              </div>
              <label>Input type<select id="fx-format">${formats.map((f,i)=>'<option value="'+f+'">'+names[i]+'</option>').join('')}</select></label>
              <p id="fx-hint"></p>
              <div id="fx-final">${currencies.map(c=>'<label>'+c+'<select aria-label="'+c+' FINAL" id="fx-'+c+'"><option value="">—</option>'+options+'</select></label>').join('')}</div>
              <textarea id="fx-text" rows="7" spellcheck="false" aria-label="Snapshot rows"></textarea>
              <div class="fx-bar"><span id="fx-progress"></span><button class="link" id="fx-template">Insert blank rows</button></div>
              <div class="fx-actions"><button class="primary" id="fx-save">Save snapshot</button><button id="fx-cancel">Cancel</button></div>
              <p id="fx-validation" role="status"></p>
            </div>
            <div id="fx-snapshot">
              <p id="fx-stamp"></p>
              <div id="fx-table"></div>
              <div class="fx-actions"><button id="fx-edit">Edit snapshot</button><button id="fx-copy">Copy bias</button></div>
            </div>
            <div class="fx-bar fx-examples"><span>Try a sample</span><button data-demo="0">Sep 2024</button><button data-demo="1">Jan 2025</button></div>
          </section>
          <section class="fx-card">
            <div class="fx-bar"><h3>Bias list</h3><b id="fx-total"></b></div>
            <p id="fx-status" role="status"></p>
            <div id="fx-list"></div>
            <div id="fx-review"></div>
            <details id="fx-filter"><summary id="fx-why"></summary><div id="fx-excluded"></div></details>
          </section>
        </div>
        <details class="fx-card"><summary>How FXD scores work</summary>
          <p>Combine the highs and lows of candles 2 and 3 back. D1 uses monthly candles, H4 weekly and H1 daily. A price on the boundary counts as inside. Skip periods with no trading candle.</p>
          <p>The leading positive or negative count sets strength. Opposing extremes of 4–6 mark a currency invalid (i). Only pairs with at least one extreme and enough gap qualify. BUY favors the base currency. SELL favors the quote.</p>
          <p>TF shows the stronger side’s dominant timeframe. Ties favor D1, H4, then H1. FINAL-only input has no TF. Check price structure separately before considering an entry.</p>
          <p>Saving sends the current shortlist to Risk Guard on this device. A draft or sample never replaces saved data. Legacy uses separate net scoring with optional CHF. No orders are sent or cancelled.</p>
        </details>
      </section>`;
    let state, demo = null, editing = false, gap, drafts = {}, type, resumeDraft = false;
    const announce = message => { $('error').hidden = !message; $('error').textContent = message; };

    function commit(next) {
      try {
        if (JSON.stringify(load()) !== JSON.stringify(state)) throw new Error('Snapshot changed in another tab. Reload before saving.');
        localStorage.setItem(key, JSON.stringify(validate(next)));
      } catch (e) { announce('Could not save. ' + e.message); return false; }
      state = next;
      announce('');
      global.dispatchEvent(new CustomEvent('wagfx:matrix-updated'));
      return true;
    }

    function start(snapshot) {
      demo = null;
      editing = true;
      type = snapshot?.format || 'final';
      drafts = snapshot ? {[type]: snapshot.text} : {};
      $('at').value = snapshot?.at || hour();
      $('feed').value = snapshot?.feed || state.current?.feed || 'OANDA';
      $('format').value = type;
      const values = snapshot?.format === 'final' ? evaluate(snapshot).scores : {};
      currencies.forEach(c => { $(c).value = values[c]?.value ?? ''; });
      setFormat();
      render();
    }

    function setFormat() {
      type = $('format').value;
      $('final').hidden = type !== 'final';
      $('text').hidden = $('template').hidden = type === 'final';
      $('text').value = drafts[type] || '';
      $('text').placeholder = placeholders[type] || '';
      $('hint').textContent = instructions[type];
      $('validation').textContent = '';
      progress();
    }
    function progress() {
      const n = type === 'final' ? currencies.filter(c => $(c).value !== '').length :
        $('text').value.split(/\n/).filter(l => l.trim()).length;
      $('progress').textContent = type === 'final' ? n + ' / 7 selected' : n + ' lines';
    }

    function snapshotView(s, data) {
      const stale = Date.now() - data.stamp >= 3600000;
      $('stamp').textContent = stamp(s) + ' · ' + names[formats.indexOf(s.format)] +
        (!demo && stale ? ' · Check age (1h+)' : '');
      $('stamp').classList.toggle('warn', !demo && stale);
      const raw = s.format !== 'final';
      $('table').innerHTML = '<table><thead><tr><th>CUR</th>' +
        (raw ? '<th>D1</th><th>H4</th><th>H1</th>' : '') + '<th>FINAL</th></tr></thead><tbody>' +
        currencies.map(c => {
          const {value, raw: row} = data.scores[c];
          const cells = row ? row.map(r => '<td>'+label(r)+'</td>').join('') : '';
          return '<tr><th>'+c+'</th>'+cells+'<td><b class="pill '+tone(value)+'">'+
            (value === 'i' ? 'i' : signed(value))+'</b></td></tr>';
        }).join('') + '</tbody></table>';
      $('edit').hidden = !!demo;
      $('new').textContent = demo ? 'Exit sample' : 'New snapshot';
    }

    function showList(data) {
      const list = data?.shortlist || [];
      $('total').textContent = data ? list.length + ' / 21' : '—';
      $('status').textContent = !data ? 'Save a complete snapshot or open a historical sample to see the bias list.' :
        demo ? 'Historical sample · Risk Guard unchanged' :
        !list.length ? 'No pairs qualify at this gap.' : 'Select a pair to review in Risk Guard.';
      $('list').innerHTML = ['LONG','SHORT'].map(d => {
        const matches = list.filter(x => x.direction === d);
        if (!matches.length) return '';
        return '<section class="'+(d==='LONG'?'up':'down')+'"><div class="fx-pair"><strong>'+direction(d)+
          ' · '+matches.length+'</strong><span>Gap</span><span>TF</span></div>' +
          matches.map(x => '<button class="fx-pair" data-symbol="'+x.symbol+'" '+(demo?'disabled':'')+'><b>'+
            x.symbol+'</b><b>'+x.gap+'</b><span>'+(x.tf || '—')+'</span></button>').join('') + '</section>';
      }).join('');
      $('filter').hidden = !data;
      $('review').textContent = '';
      if (!data) return;
      $('why').textContent = 'Excluded pairs (' + data.excluded.length + ')';
      $('excluded').innerHTML = data.excluded.map(x => '<div class="fx-bar"><b>'+x.symbol+
        '</b><span>'+x.reason+(x.gap == null ? '' : ' · '+x.gap)+'</span></div>').join('');
      if (demo || !state.previous) return;
      const before = evaluate(state.previous, gap).shortlist;
      const changes = [];
      for (const x of list) {
        const old = before.find(o => o.symbol === x.symbol);
        if (!old || old.direction !== x.direction) changes.push((old?'Flip ':'New ')+direction(x.direction)+' '+x.symbol);
      }
      for (const x of before) if (!list.some(o => o.symbol === x.symbol)) changes.push('Removed '+direction(x.direction)+' '+x.symbol);
      $('review').textContent = 'Compared with ' + stamp(state.previous) + ' at gap ≥ ' + gap +
        '\n' + (changes.join('\n') || 'No direction or eligibility changes.');
    }

    function render() {
      const old = state.source === 'legacy';
      $('main').setAttribute('aria-pressed', String(!old));
      $('old').setAttribute('aria-pressed', String(old));
      $('source').textContent = 'Risk Guard uses ' + (old ? 'Legacy' : 'saved FXD');
      legacy.hidden = !old;
      $('mainView').hidden = old;
      $('gap').value = gap;
      $('label').textContent = demo ? 'Sample · read only' : editing ? 'Enter scores' : 'Saved snapshot';
      $('editor').hidden = !editing;
      $('snapshot').hidden = editing;
      $('new').hidden = editing;
      $('cancel').hidden = !state.current;
      $('gap').disabled = editing && !!state.current;
      root.querySelectorAll('[data-demo]').forEach(b => b.setAttribute('aria-pressed', String(examples[+b.dataset.demo].at === demo?.at)));
      const snapshot = demo || state.current;
      const data = editing ? null : evaluate(snapshot, gap);
      if (data) snapshotView(snapshot, data);
      showList(data);
    }

    function refresh() {
      try {
        const next = load();
        if (state && JSON.stringify(next) === JSON.stringify(state)) return;
        state = next;
        announce('');
        gap = state.gap;
        demo = null;
        editing = false;
        if (state.current) render();
        else start();
      } catch (e) {
        state = null;
        $('mainView').hidden = true;
        legacy.hidden = false;
        $('source').textContent = 'FXD unavailable';
        announce('FXD storage unavailable. Restore a valid backup. ' + e.message);
      }
    }

    $('editor').oninput = () => { $('validation').textContent = ''; progress(); };
    $('format').onchange = () => { drafts[type] = $('text').value; setFormat(); };
    $('template').onclick = () => {
      if ($('text').value.trim() && !confirm('Replace the draft with blank rows?')) return;
      $('text').value = (type==='card' ? currencies : global.FXD.pairs).join(' \n')+' ';
      progress();
      $('text').focus();
    };
    $('save').onclick = () => {
      const text = type === 'final' ? currencies.map(c => c+' '+$(c).value).join('\n') : $('text').value;
      const current = {format:type, text, at:$('at').value, feed:$('feed').value.trim()};
      try {
        if (type === 'final' && currencies.some(c => !$(c).value)) throw new Error('Select all seven FINAL scores.');
        evaluate(current, gap);
      } catch (e) { $('validation').textContent = e.message; return; }
      if (state.current && current.at < state.current.at && !confirm('This close is older than the saved snapshot. Replace it?')) return;
      if (!commit({...state, gap, current, previous:state.current})) return;
      editing = false;
      render();
      $('label').scrollIntoView({block:'center'});
    };
    $('edit').onclick = () => start(state.current);
    $('cancel').onclick = () => { editing = false; gap = state.gap; render(); };
    $('new').onclick = () => {
      if (!demo) return start();
      demo = null;
      gap = state.gap;
      editing = !state.current || resumeDraft;
      render();
    };
    $('gap').onchange = () => {
      const value = Number($('gap').value);
      if (demo || commit({...state, gap:value})) gap = value;
      render();
    };
    $('copy').onclick = async () => {
      const s = demo || state.current;
      const rows = evaluate(s,gap).shortlist.map(x=>[direction(x.direction), x.symbol, x.gap, x.tf].filter(Boolean).join(' '));
      const text = [demo?'FXD SAMPLE':'FXD',stamp(s),'Min gap '+gap,...(rows.length?rows:['No pairs'])].join('\n');
      try { await navigator.clipboard.writeText(text); announce('Bias copied.'); }
      catch { prompt('Copy bias', text); }
    };
    root.onclick = e => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.id === 'fx-main' || btn.id === 'fx-old') {
        if (!state) return;
        const source = btn.id === 'fx-main' ? 'fxd' : 'legacy';
        if (source !== state.source && commit({...state, source})) render();
      } else if (btn.dataset.demo) {
        if (!demo) resumeDraft = editing;
        demo = {...examples[Number(btn.dataset.demo)], format:'card', feed:'OANDA'};
        editing = false;
        gap = 5;
        render();
      } else if (btn.dataset.symbol && !demo) openRisk(btn.dataset.symbol);
    };
    global.addEventListener('storage', e => { if (e.key === key || !e.key) refresh(); });
    global.addEventListener('focus', () => {
      if (state && !editing && !demo) render();
    });
    refresh();
    return {refresh};
  }
  global.FXD.mount = mount;
})(window);
