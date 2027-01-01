(function (root) {
  'use strict';
  const {plan, parseAlert, names, monitor} = root.FXDPlanner;
  const {Store, Book, Config} = root.WagFXRisk;
  const side = row => row.direction === 'LONG' ? 'BUY' : 'SELL';

  root.FXDPlanner.mount = function (element, handoff) {
    const $ = id => element.querySelector('#plan-'+id);
    element.innerHTML = `
      <div class="pl-title"><h2>Trade Planner</h2><span>Demo · Manual data</span></div>
      <section class="pl-panel">
        <details id="plan-transfer"><summary>Paste TradingView alert</summary>
          <p>Use the FXD2 line to update the saved FINAL scores, gap and selected pair’s prices.</p>
          <textarea id="plan-alert" rows="3" aria-label="FXD2 alert" placeholder="FXD2|OANDA|…" spellcheck="false"></textarea>
          <button id="plan-import">Review &amp; import</button>
          <p role="alert" id="plan-error"></p>
        </details>
      </section>
      <div class="pl-layout">
        <section class="pl-panel">
          <h3>Confirmed H1</h3><p id="plan-source"></p>
          <div id="plan-fields">
            <label>FXD bias<select id="plan-pair"></select></label>
            <div class="pl-fields">${['H1 close',...names].map((label,i)=>
              `<label>${label}<input type="text" inputmode="decimal" autocomplete="off" id="plan-p${i}"></label>`).join('')}</div>
            <p>Use the same feed and hour. Enter the previous day, week and month highs and lows.</p>
            <details id="plan-more"><summary>ADR14, ADV &amp; re-entry · demo</summary>
              <div class="pl-fields">
                <label>ADR14 (pips)<input id="plan-adr" inputmode="decimal"></label>
                <label>Bias driver<select id="plan-driver"><option value="">Unknown</option><option>H1</option><option>H4</option><option>D1</option></select></label>
                <label>H1 projection<select id="plan-projection"><option value="">Unknown</option><option>BUY</option><option>SELL</option><option>OFF</option></select></label>
                <label>Stopped entry price<input id="plan-previous" inputmode="decimal"></label>
              </div>
              <p>Enter a stopped entry only for a retry with the same confirmed bias. H1 projection shifts the daily box alone. Show ADV on TradingView to include this data in the hourly export.</p>
            </details>
          </div>
        </section>
        <section class="pl-panel">
          <h3 id="plan-head">Pullback plan</h3>
          <div id="plan-output" aria-live="polite"></div>
          <button id="plan-apply" hidden>Review in Risk Guard →</button>
        </section>
      </div>
      <section class="pl-panel">
        <h3>Pending review</h3><p id="plan-budget"></p><div id="plan-watch"></div>
        <p>Checks saved exposure against your latest FXD snapshot. Confirm ticket status manually in Risk Guard. No broker connection.</p>
      </section>`;
    const fields = Array.from({length:7},(_,i)=>$('p'+i));
    let version = '', state, selected, exclusion;
    const extras = ['adr','driver','projection','previous'];
    const clear = () => [...fields,...extras.map($)].forEach(el => el.value = '');
    const message = (parent, text, cls='') => {
      const el = document.createElement('div');
      el.className = cls;
      el.textContent = text;
      parent.append(el);
    };
    function pending() {
      const store = Store.trades(), matrix = Store.matrix();
      const prefs = Store.read(Config.KEYS.prefs).data || {};
      const balance = Number(prefs.balance);
      const s = Book.summary(store.list, balance);
      const rules = prefs.mode==='rulebook';
      const mode = rules?'Rulebook v0.1 · Demo':prefs.mode==='coach'?'Coach demo':'Strict';
      const pause = rules && Book.weekly(prefs);
      $('budget').textContent = !store.readable ? 'Check exposure storage.' : s.needsBalance ?
        'Enter balance in Risk Guard.' :
        mode+' · '+s.used.toFixed(2)+'% open · '+
        s.waiting.toFixed(2)+'% pending · '+s.total.toFixed(2)+'% if all fill · 2% limit';
      if (pause) $('budget').textContent+=' · '+pause+' · Pause new entries and review pending orders.';
      $('budget').className = pause || !store.readable || s.over || s.full || s.needsBalance ? 'pl-warn' : '';
      const box = $('watch');
      box.replaceChildren();
      for (const t of store.list.filter(t => t.status==='Pending')) {
        const reasons = Book.review(t,s,balance,prefs.cap || Config.CAP_DEFAULT);
        if (rules) {
          const shared=Book.conflicts(store.list.filter(x=>x!==t),t.symbol);
          if (shared.length) reasons.push('Shared currency '+shared.join(', '));
        }
        const status = [monitor(t,matrix), ...reasons].join(' · ');
        message(box, t.symbol+' '+side(t)+(t.plan?' @ '+t.plan.entry:'')+' · '+status,
          reasons.length || status.startsWith('Review')?'pl-warn':'');
      }
      if (store.readable && !box.childElementCount) message(box,'No pending tickets.');
    }
    function render() {
      const box = $('output');
      box.replaceChildren();
      $('apply').hidden = true;
      $('head').textContent = 'Pullback plan';
      if (exclusion) return message(box,exclusion,'pl-warn');
      if (!selected) return message(box,'Waiting for a qualifying pair.');
      if (fields.some(el=>!el.value.trim())) return message(box,'Enter all seven prices or paste a planner alert.');
      try {
        const options=Object.fromEntries(extras.map(key=>[key,$(key).value.trim()]));
        const p = plan(state.current,state.gap,selected,fields.map(el=>el.value.trim()),options);
        if (p.support) message(box,'Support · '+p.support+'\nResistance · '+p.resistance,'pl-range');
        if (p.reason) return message(box,p.reason,'pl-warn');
        $('head').textContent = side(p)+' LIMIT · '+p.symbol;
        for (const [name,v,cls] of [['Entry · '+p.entryName,p.entry,''],['Stop · '+p.sl+'p',p.stop,'pl-stop'],
          ['Target · '+p.targetName+' · '+p.tp+'p',p.target,'pl-target']]) {
          const line = document.createElement('div');
          line.className = 'pl-line '+cls;
          message(line,name);
          message(line,v);
          box.append(line);
        }
        message(box,'Minimum 1:'+p.rr+(p.extended?' · Extended past closer levels':''),'pl-note');
        if (p.deeper) message(box,'Next entry used to reach the 50p minimum.','pl-note');
        message(box,'+1R at '+p.oneR+(p.obstacle?' · Earlier level '+p.obstacle:'')+' · Review SL after costs.','pl-note');
        const {adr,driver,projection}=p.options;
        const multi=adr && p.route>adr;
        message(box,'To entry + TP = '+p.route+'p'+(adr?' / ADR14 '+adr+'p = '+(p.route/adr).toFixed(2)+'×':' · ADR14 unknown')+
          ' · '+(driver||'TF unknown')+' · H1 projection '+(projection||'unknown'),multi?'pl-warn':'pl-note');
        if (multi) message(box,'May span sessions. This ratio does not predict duration.','pl-note');
        if (driver==='H4' || driver==='D1')
          message(box,driver==='H4'?'Check weekly ADV on Thu/Fri.':'Check monthly ADV in the last week of the month.','pl-note');
        if (p.skip) {
          message(box,'Demo SKIP · H1 drives bias, route exceeds ADR14 and projected bias drops or flips.','pl-warn');
          return;
        }
        if (Date.now()-p.stamp>=3600000) {
          message(box,'Historical preview only. Refresh the hourly scores and prices.','pl-warn');
          return;
        }
        $('apply').hidden = false;
        return p;
      } catch(e) { message(box,e.message,'pl-warn'); }
    }
    function refresh(symbol) {
      pending();
      try {
        state = FXD.load();
        const data = state.current && FXD.evaluate(state.current,state.gap);
        const rows = data?.shortlist || [];
        const next = JSON.stringify([state.gap,state.current]);
        const pair = symbol || selected || rows[0]?.symbol;
        // A removed bias must never silently select a different market.
        const skipped = data?.excluded.find(x=>x.symbol===pair);
        exclusion = skipped ? pair+' · '+skipped.reason+(skipped.gap==null?'':' · Gap '+skipped.gap) : '';
        const value = skipped || rows.some(x=>x.symbol===pair) ? pair : rows[0]?.symbol;
        if (version!==next || selected!==value) clear();
        version=next;
        selected=value;
        const options = rows.map(x=>new Option(x.symbol+' · '+side(x)+' · Gap '+x.gap,x.symbol));
        if (skipped) options.unshift(new Option(exclusion,pair));
        $('pair').replaceChildren(...options);
        $('pair').value=selected || '';
        $('fields').hidden=!selected;
        fields.forEach(el=>el.disabled=!!skipped);
        $('source').textContent = !data ? 'Save a snapshot in FXD Bias or import an alert.' :
          state.current.feed+' · '+state.current.at.replace('T',' ')+' PH'+(Date.now()-data.stamp>=3600000?' · Stale':'')+
          (rows.length?'':' · No qualifying pairs');
        render();
      } catch(e) {
        version=''; selected=null; exclusion=''; clear(); $('fields').hidden=true;
        $('source').textContent=e.message;
        render();
      }
    }
    $('pair').onchange = () => refresh($('pair').value);
    [...fields,...extras.map($)].forEach(el=>el.oninput=render);
    $('apply').onclick = () => { refresh(); const p=render(); if (p) handoff(p); };
    $('import').onclick = () => {
      try {
        const {current,gap,symbol,prices,options} = parseAlert($('alert').value);
        const old=FXD.load();
        if (old.current && current.at<old.current.at) throw Error('Alert predates your saved close.');
        const hit=FXD.evaluate(current,gap).shortlist.find(x=>x.symbol===symbol);
        if (!confirm('Save FINAL scores and gap '+gap+' for '+current.feed+' · '+current.at.replace('T',' ')+
          ' PH?\n'+symbol+' · '+(hit?side(hit):'No bias')+'\nThis replaces the active snapshot.')) return;
        if (JSON.stringify(FXD.load())!==JSON.stringify(old)) throw Error('Snapshot changed. Retry.');
        const sameHour=old.current?.at===current.at;
        const previous=sameHour ? old.previous : old.current;
        if (sameHour && old.current.feed===current.feed)
          current.plannerSources={...old.current.plannerSources,...current.plannerSources};
        localStorage.setItem(FXD.key,JSON.stringify(FXD.validate({...old,current,gap,previous})));
        root.dispatchEvent(new CustomEvent('wagfx:matrix-updated'));
        refresh(symbol);
        clear();
        if (hit) {
          fields.forEach((el,i)=>el.value=prices[i]);
          for (const [key,value] of Object.entries(options)) $(key).value=value;
        }
        render();
        $('error').textContent='';
        $('alert').value='';
        $('transfer').open=false;
        if (!hit) $('source').textContent+=' · '+symbol+' excluded. No plan imported.';
      } catch(e) { $('error').textContent=e.message; }
    };
    root.addEventListener('storage',()=>refresh());
    root.addEventListener('wagfx:matrix-updated',()=>refresh());
    root.addEventListener('wagfx:exposure-updated',pending);
    setInterval(()=>{if (!element.closest('[hidden]')) { pending(); render(); }},15000);
    refresh();
    return {refresh};
  };
})(window);
