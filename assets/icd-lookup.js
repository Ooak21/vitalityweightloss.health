// ICD-10 lookup for the diagnosis boxes: a type-ahead list, and the description for a typed code.
// The behavioral-health list in assets/icd10-bh.js answers first. Anything else comes from the National Library of
// Medicine's public ICD-10-CM lookup (clinicaltables.nlm.nih.gov). Only the text typed in the diagnosis box is sent.
(function(){
  const css=document.createElement('style');
  css.textContent='.icd-dd{position:absolute;left:0;top:100%;z-index:60;min-width:100%;width:max-content;max-width:min(460px,80vw);background:#fff;border:1px solid #d9e2e6;border-radius:10px;box-shadow:0 10px 30px -12px rgba(16,24,40,.35);max-height:260px;overflow-y:auto;margin-top:2px}'
    +'.icd-item{display:flex;gap:10px;align-items:baseline;width:100%;text-align:left;padding:8px 10px;font-size:12px;color:#16201d;background:#fff;border:0;border-bottom:1px solid #f1f3f7;cursor:pointer;text-transform:none}'
    +'.icd-item:hover{background:#f1f5f7}.icd-code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:600;min-width:64px}.icd-label{color:#3d4a45}';
  document.head.appendChild(css);
  const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const bare=c=>String(c||'').toUpperCase().replace(/[\s.]/g,'');
  const cache={};
  async function full(q){
    const k=q.toLowerCase(); if(cache[k]) return cache[k];
    try{
      const r=await fetch('https://clinicaltables.nlm.nih.gov/api/icd10cm/v3/search?sf=code,name&maxList=40&terms='+encodeURIComponent(q));
      const j=await r.json(), words=k.split(/\s+/).filter(Boolean);
      const rows=((j&&j[3])||[]).map(([code,label])=>({code,label}));
      const rank=x=>{ const l=x.label.toLowerCase(); return (words.every(w=>l.includes(w))?0:1)*1000+x.code.replace('.','').length*10+Math.min(9,Math.floor(l.length/12)); };
      return (cache[k]=rows.sort((a,b)=>rank(a)-rank(b)||a.code.localeCompare(b.code)));
    }catch(e){ return []; }
  }
  /** The code as written on a claim and its description, or null when it is not a billable ICD-10-CM code. */
  window.icdDescribe=async function(code){
    const c=bare(code); if(c.length<3) return null;
    const hit=((window.ICD10||{}).ICD10_BH||[]).find(r=>bare(r[0])===c); if(hit) return { code:hit[0], label:hit[1] };
    const dotted=c.length>3?c.slice(0,3)+'.'+c.slice(3):c;
    return (await full(dotted)).find(r=>bare(r.code)===c)||null;
  };
  const listOf=inp=>inp.parentElement&&inp.parentElement.querySelector(':scope > .icd-dd');
  /** oninput="icdSuggest(this, r => ...)". The input needs its own wrapper element; the list opens under it. */
  window.icdSuggest=function(inp,onPick){
    const M=window.ICD10; if(!M||!inp) return;
    inp.__icdPick=onPick; let dd=listOf(inp); const q=String(inp.value||'').trim();
    if(!q){ if(dd) dd.remove(); return; }
    const rows=M.icdSearch(q,10);
    if(rows.length<10&&q.length>=3){
      clearTimeout(inp.__icdT); inp.__icdT=setTimeout(async()=>{ const more=await full(q); if(String(inp.value||'').trim()!==q||document.activeElement!==inp) return;
        if(more.length&&!(inp.__icdMore&&inp.__icdMore.q===q)){ inp.__icdMore={q,add:more}; window.icdSuggest(inp,inp.__icdPick); } },250);
    }
    if(inp.__icdMore&&inp.__icdMore.q===q){ const have=new Set(rows.map(r=>r.code)); inp.__icdMore.add.filter(r=>!have.has(r.code)).slice(0,15-rows.length).forEach(r=>rows.push(r)); }
    if(!rows.length){ if(dd) dd.remove(); return; }
    if(!dd){ dd=document.createElement('div'); dd.className='icd-dd'; inp.parentElement.style.position='relative'; inp.parentElement.appendChild(dd); }
    if(!inp.__icdOn){ inp.__icdOn=true; inp.setAttribute('autocomplete','off');
      inp.addEventListener('blur',()=>setTimeout(()=>{ const d=listOf(inp); if(d) d.remove(); },160));
      inp.addEventListener('keydown',e=>{ const d=listOf(inp); if(!d) return; if(e.key==='Escape'){ d.remove(); } else if(e.key==='Enter'){ const first=d.querySelector('.icd-item'); if(first){ e.preventDefault(); first.dispatchEvent(new MouseEvent('mousedown')); } } });
    }
    dd.innerHTML=rows.map(r=>`<button type="button" tabindex="-1" class="icd-item" data-code="${esc(r.code)}" data-label="${esc(r.label)}"><span class="icd-code">${esc(r.code)}</span><span class="icd-label">${esc(r.label)}</span></button>`).join('');
    // Keep the list on the screen: on a phone the description box starts too far right for a full-width list.
    dd.style.left='0px'; const b0=dd.getBoundingClientRect(), over=b0.right-(document.documentElement.clientWidth-8); if(over>0) dd.style.left=-Math.min(over,b0.left-8)+'px';
    dd.querySelectorAll('.icd-item').forEach(b=>b.addEventListener('mousedown',e=>{ e.preventDefault(); const pick={code:b.dataset.code,label:b.dataset.label}; dd.remove(); inp.__icdPick(pick); }));
  };
  /** After a code is typed: write it the claim way and fill the description. A description typed for this code is kept;
   *  one that came with the old code (looked up, pulled, or saved with it: data-icd-auto) never stays next to a new
   *  code. `put(code,label)` stores the pair. */
  window.icdFill=async function(codeEl,labelEl,put){
    const c=bare(codeEl.value); if(/^[A-Z][0-9][0-9A-Z]{1,5}$/.test(c)) codeEl.value=c.length>3?c.slice(0,3)+'.'+c.slice(3):c;
    const typed=codeEl.value;
    // Clear the old code's description before looking up, so a save during the lookup cannot store a wrong pair.
    if(labelEl.dataset.icdAuto&&labelEl.value===labelEl.dataset.icdAuto) labelEl.value='';
    labelEl.dataset.icdAuto=''; put(typed,labelEl.value);
    const r=await window.icdDescribe(typed);
    if(!r||codeEl.value!==typed||labelEl.value.trim()) return;
    labelEl.value=r.label; labelEl.dataset.icdAuto=r.label; put(typed,r.label);
  };
})();
