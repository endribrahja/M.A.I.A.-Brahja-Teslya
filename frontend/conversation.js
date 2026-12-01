import {mountQuestionCatalog} from './question-catalog.js';
import {api,esc,num,day} from './api.js';

function markdown(target, text) {
  target.replaceChildren();
  let block, fenced=false;
  for(const line of text.split('\n')) {
    if(line.startsWith('```')) {fenced=!fenced;block=null;continue;}
    if(fenced) {
      if(!block) {block=document.createElement('pre');target.append(block);}
      block.append(line+'\n');
      continue;
    }
    if(!line.trim()) {block=null;continue;}
    if(line.startsWith('|')&&line.trimEnd().endsWith('|')) {
      const cells=line.trim().slice(1,-1).split('|');
      if(cells.every(cell=>/^\s*:?-+:?\s*$/.test(cell))) continue;
      if(block?.tagName!=='TABLE') {block=document.createElement('table');target.append(block);}
      const header=!block.rows.length;
      const row=block.insertRow();
      for(const cell of cells) {
        const element=document.createElement(header?'th':'td');
        element.textContent=cell.trim();
        if(header) element.scope='col';
        row.append(element);
      }
      continue;
    }
    const heading=line.match(/^#{1,4}\s+(.*)$/);
    const list=line.match(/^\s*(?:([-*+])|(\d+)\.)\s+(.*)$/);
    const tag=list?(list[1]?'UL':'OL'):null;
    const element=document.createElement(tag?'li':heading?'h3':'p');
    const content=list?list[3]:heading?heading[1]:line;
    for(const token of content.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\((?:https?:\/\/|\/#)[^\s)]+\))/)) {
      if(token.startsWith('**')&&token.endsWith('**')) {
        const strong=document.createElement('strong');
        strong.textContent=token.slice(2,-2);
        element.append(strong);
      } else if(token.startsWith('`')&&token.endsWith('`')) {
        const code=document.createElement('code');
        code.textContent=token.slice(1,-1);
        element.append(code);
      } else {
        const link=token.match(/^\[([^\]]+)\]\(((?:https?:\/\/|\/#)[^\s)]+)\)$/);
        if(link) {
          const anchor=document.createElement('a');
          anchor.href=link[2];
          anchor.textContent=link[1];
          if(!link[2].startsWith('/#')) {anchor.target='_blank';anchor.rel='noopener noreferrer';}
          element.append(anchor);
        } else element.append(token);
      }
    }
    if(tag) {
      if(block?.tagName!==tag) {
        block=document.createElement(tag);
        if(tag==='OL') block.start=Number(list[2]);
        target.append(block);
      }
      block.append(element);
    } else {
      block=null;
      target.append(element);
    }
  }
}

function toolChart(series) {
  if(!['water','gas'].includes(series.utility)||!Array.isArray(series.rows)) return null;
  const node=document.createElement('details');
  node.className='chat-chart';
  node.open=true;
  const title=document.createElement('summary');
  title.textContent=series.title+' · '+(series.utility==='water'?'Acqua':'Gas')+' (m³)';
  node.append(title);
  const graph=document.createElement('div');
  graph.className='chat-series '+series.utility;
  graph.setAttribute('aria-hidden','true');
  const values=document.createElement('ul');
  const max=Math.max(.001,...series.rows.map(row=>row.value??0));
  for(const row of series.rows) {
    if(!/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue;
    const value=Number.isFinite(row.value)?row.value:null;
    const bar=document.createElement('i');
    const item=document.createElement('li');
    const label=day(row.date)+' · '+(value==null?'N/D':num(value)+' m³');
    item.textContent=label;
    bar.title=label;
    bar.style.height=Math.max(1,(value??0)/max*100)+'%';
    if(value==null) bar.className='missing';
    graph.append(bar);
    values.append(item);
  }
  const numbers=document.createElement('details');
  const label=document.createElement('summary');
  label.textContent='Valori e periodi';
  numbers.append(label,values);
  node.append(graph,numbers);
  return node;
}

export function mountConversation(home, openScene, context={}) {
  const root=document.querySelector('.chat-card');
  const log=root.querySelector('#chat-log'), form=root.querySelector('#assistant-form');
  const url='/homes/'+home+'/conversations';
  const lifecycle=new AbortController();
  const panel=document.createElement('details');
  panel.className='chat-controls';
  panel.innerHTML='<summary>Cronologia</summary><div class="chat-history"><input type="search" name="history-query" autocomplete="off" aria-label="Cerca conversazioni" placeholder="Cerca conversazioni…"><select aria-label="Conversazioni salvate"></select><div class="chat-history-actions"><button class="secondary small" data-chat="rename">Rinomina</button><button class="secondary small" data-chat="delete">Elimina</button><button class="secondary small" data-chat="regenerate">Rigenera</button></div></div>';
  root.querySelector('.chat-workspace').prepend(panel);
  const select=panel.querySelector('select'), search=panel.querySelector('input');
  const status=root.querySelector('[data-chat-status]'), modelStatus=root.querySelector('[data-model-status]');
  const stop=root.querySelector('[data-chat=stop]'), retry=root.querySelector('[data-chat=retry]');
  const textarea=form.querySelector('textarea');
  const submit=form.querySelector('[type=submit]'), suggestions=root.querySelector('.suggestions');
  const configured=root.dataset.modelConfigured==='true';
  const modelLabel=root.dataset.modelName;
  const memoryKey='maia-conversation-'+home;
  const draftKey='maia-draft-'+home;
  const recentQuestions=[];
  mountQuestionCatalog(form.querySelector('[data-question-catalog]'),textarea,configured,recentQuestions);
  let list=[], activeId=null, generation, revision=0, hasMessages=false, loading=false;
  function options() {
    const query=search.value.trim().toLocaleLowerCase('it');
    const days=new Map();
    for(const item of list) {
      if(item.id!==activeId&&!item.title.toLocaleLowerCase('it').includes(query)) continue;
      const label=new Intl.DateTimeFormat('it-IT',{dateStyle:'medium',timeZone:'Europe/Rome'}).format(item.updated*1000);
      if(!days.has(label)) days.set(label,[]);
      days.get(label).push(`<option value="${item.id}">${esc(item.title)}</option>`);
    }
    select.innerHTML='<option value="">Nuova conversazione</option>'+[...days].map(([label,items])=>`<optgroup label="${esc(label)}">${items.join('')}</optgroup>`).join('');
    select.value=activeId??'';
    panel.querySelectorAll('[data-chat]').forEach(b=>b.disabled=!activeId||!!generation||loading||(b.dataset.chat==='regenerate'&&!hasMessages));
  }
  function showSuggestions(last='') {
    const query=last.toLocaleLowerCase('it');
    const notice=context.hasAnomaly?'Ho registrato consumi insoliti?':'Come posso risparmiare acqua?';
    const items=!last?['Analizza i miei consumi.','Quanto sto spendendo questo mese?',configured?'Mostrami la mia casa.':'Quanta acqua ho consumato oggi?',notice]:
      query.includes('gas')?['Quanto gas ho consumato questo mese?','Come posso ridurre il consumo di gas?']:
      query.includes('acqua')?['Quanta acqua ho consumato oggi?','Come posso ridurre il consumo di acqua?']:
      [context.hasAnomaly?(configured?'Spiegami l’ultima anomalia.':'Ho registrato consumi insoliti?'):'Come stanno andando i miei consumi?',
        'Come si confrontano i miei consumi con il periodo precedente?',
        'Quanto sto spendendo questo mese?'];
    suggestions.replaceChildren();
    for(const question of items.filter(question=>question.toLocaleLowerCase('it')!==query).slice(0,last?3:4)) {
      const button=document.createElement('button');
      button.className='secondary small';
      button.textContent=question;
      if(question==='Mostrami la mia casa.'&&!configured) button.dataset.page='house';
      else button.dataset.question=question;
      suggestions.append(button);
    }
  }
  function welcome() {
    log.replaceChildren(root.querySelector('#chat-welcome').content.cloneNode(true));
    showSuggestions();
  }
  function resizeComposer() {
    textarea.style.height='auto';
    textarea.style.height=Math.min(150,textarea.scrollHeight)+'px';
    submit.disabled=!!generation||loading||!textarea.value.trim();
  }
  function updateDraft(){
    resizeComposer();
    if(textarea.value) window.sessionStorage.setItem(draftKey,textarea.value);
    else window.sessionStorage.removeItem(draftKey);
  }
  textarea.addEventListener('input',updateDraft,{signal:lifecycle.signal});
  function bubble(role,text) {
    const shell=document.createElement('article'), content=document.createElement('div');
    shell.className='chat-bubble '+(role==='user'?'from-user':'');
    shell.append(content);
    if(role==='assistant') {
      markdown(content,text);
      const copy=document.createElement('button');
      copy.className='secondary small';
      copy.textContent='Copia';
      copy.onclick=()=>navigator.clipboard.writeText(content.innerText).then(()=>status.textContent='Risposta copiata.').catch(()=>status.textContent='Copia non disponibile.');
      shell.append(copy);
    } else content.textContent=text;
    log.append(shell);
    log.scrollTop=log.scrollHeight;
    return content;
  }
  function attachArtifacts(target, artifacts) {
    const actions=document.createElement('div');
    actions.className='chat-artifacts';
    for(const {type,value} of artifacts) {
      if(type==='series') {
        const chart=toolChart(value);
        if(chart) actions.append(chart);
      } else if(type==='view'&&typeof value==='string') {
        const button=document.createElement('button');
        button.type='button';
        button.className='secondary small';
        button.textContent='Visualizza nella casa 3D';
        button.onclick=()=>openScene(value);
        actions.append(button);
      } else if(type==='navigate'&&['home','house','water','gas','meters','history','bell'].includes(value)) {
        const pages={home:'Panoramica',house:'Casa virtuale',water:'Acqua',gas:'Gas',meters:'Contatori',history:'Storico',bell:'Notifiche'};
        const link=document.createElement('a');
        link.href='#'+value;
        link.textContent='Apri '+pages[value];
        actions.append(link);
      } else if(type==='report'&&Array.isArray(value)&&value.length===2&&value.every(date=>/^\d{4}-\d{2}-\d{2}$/.test(date))) {
        const link=document.createElement('a');
        link.href='/api/homes/'+home+'/report.pdf?'+new URLSearchParams({start:value[0],end:value[1]});
        link.textContent='Scarica il report PDF';
        actions.append(link);
      }
    }
    if(actions.childElementCount) target.after(actions);
  }
  async function refresh() {
    list=await api(url,'GET',undefined,lifecycle.signal);
    if(!lifecycle.signal.aborted) options();
  }
  async function load(id) {
    const version=++revision;
    loading=Boolean(id);
    retry.hidden=true;
    status.textContent='';
    resizeComposer();
    activeId=id;
    hasMessages=false;
    if(id) window.sessionStorage.setItem(memoryKey,String(id));
    else window.sessionStorage.removeItem(memoryKey);
    log.replaceChildren();
    options();
    if(!id) {welcome();return;}
    let result;
    try {result=await api(url+'/'+id,'GET',undefined,lifecycle.signal);}
    finally {
      if(version===revision) {loading=false;resizeComposer();options();}
    }
    if(version!==revision||lifecycle.signal.aborted) return;
    hasMessages=result.messages.length>0;
    recentQuestions.splice(0,recentQuestions.length,...new Set(result.messages.filter(item=>item.role==='user').map(item=>item.content).reverse()));
    if(!hasMessages) welcome();
    else for(const item of result.messages) {
      const target=bubble(item.role,item.content);
      if(item.artifacts?.length) attachArtifacts(target,item.artifacts);
    }
    retry.hidden=result.messages.at(-1)?.role!=='user';
    showSuggestions(result.messages.findLast(item=>item.role==='user')?.content);
    options();
  }
  function error(err) {if(!lifecycle.signal.aborted) status.textContent=err.message??'Operazione non riuscita.';}
  async function ask(question, regenerate=false) {
    if(generation||loading||(!question&&!regenerate)) return;
    const controller=generation=new AbortController();
    select.disabled=true;
    stop.hidden=false;
    retry.hidden=true;
    log.setAttribute('aria-busy','true');
    submit.disabled=true;
    suggestions.replaceChildren();
    options();
    status.textContent='Elaborazione…';
    let target, requestId, previousAnswer, frame=0, text='';
    function renderText(){
      frame=0;
      const follow=log.scrollHeight-log.scrollTop-log.clientHeight<48;
      markdown(target,text);
      if(follow) log.scrollTop=log.scrollHeight;
    }
    const deadline=window.setTimeout(()=>controller.abort('timeout'),90_000);
    const artifacts=[];
    try {
      if(!activeId) {
        const created=await api(url,'POST',undefined,controller.signal);
        activeId=created.id;
        window.sessionStorage.setItem(memoryKey,String(activeId));
      }
      if(lifecycle.signal.aborted||controller.signal.aborted) return;
      const response=await fetch('/api'+url+'/'+activeId+'/generate',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(regenerate?{regenerate:true}:{question}),signal:controller.signal
      });
      if(lifecycle.signal.aborted) return;
      requestId=response.headers.get('X-Request-ID');
      if(!response.ok) {
        const detail=(await response.json().catch(()=>({}))).detail;
        throw new Error(typeof detail==='string'?detail:'Generazione non riuscita.');
      }
      log.querySelector('.chat-welcome')?.remove();
      if(question) {
        bubble('user',question);
        recentQuestions.unshift(question);
        if(textarea.value.trim()===question) {textarea.value='';updateDraft();}
      }
      hasMessages=true;
      if(!question) {
        const last=log.lastElementChild;
        if(last&&!last.classList.contains('from-user')) previousAnswer=last;
      }
      target=bubble('assistant','');
      if(previousAnswer) previousAnswer.hidden=true;
      let buffer='', done=false, responseMode;
      const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
      try {
        while(true) {
          const {value,done:ended}=await reader.read();
          if(ended) break;
          buffer+=value;
          const lines=buffer.split('\n');
          buffer=lines.pop();
          for(const line of lines) {
            const message=JSON.parse(line);
            if(message.type==='text') {
              if(!text&&responseMode==='model') modelStatus.textContent=modelLabel?'Modello raggiunto · '+modelLabel:'Modello raggiunto';
              text+=message.value;
              if(!frame) frame=window.requestAnimationFrame(renderText);
            }
            if(message.type==='mode') {
              responseMode=message.value;
              if(message.value==='local') modelStatus.textContent='Analisi statistica locale · Capacità limitate';
              if(message.value==='missing_configuration') modelStatus.textContent='Configurazione incompleta · Analisi statistica locale';
            }
            if(message.type==='error') throw new Error(message.value);
            if(['report','view','series','navigate'].includes(message.type)) artifacts.push(message);
            if(message.type==='done') done=true;
          }
        }
      } finally {
        await reader.cancel().catch(()=>{});
        window.cancelAnimationFrame(frame);
        if(!lifecycle.signal.aborted) renderText();
      }
      if(!done) throw new Error('Generazione interrotta. Puoi rigenerare la risposta.');
      previousAnswer?.remove();
      status.textContent='';
      showSuggestions(question);
      attachArtifacts(target,artifacts);
    } catch(err) {
      if(lifecycle.signal.aborted) return;
      if(target&&!target.textContent.trim()) target.parentElement.remove();
      else if(target) {
        const label=document.createElement('p');
        label.className='muted';
        label.textContent='Risposta parziale';
        target.parentElement.prepend(label);
      }
      if(previousAnswer) previousAnswer.hidden=false;
      if(controller.signal.aborted) status.textContent=controller.signal.reason==='timeout'
        ?'Tempo di risposta scaduto. Puoi rigenerare la risposta.':'Generazione interrotta.';
      else if(err instanceof TypeError) status.textContent='Connessione persa. Riapri la conversazione per verificare l’ultimo messaggio.';
      else error(err);
      retry.hidden=!hasMessages;
      if(requestId) status.textContent+=' Riferimento '+requestId.slice(0,12)+'.';
    } finally {
      window.clearTimeout(deadline);
      generation=null;
      if(!lifecycle.signal.aborted) {
        select.disabled=false;
        stop.hidden=true;
        log.removeAttribute('aria-busy');
        resizeComposer();
        options();
        refresh().catch(error);
      }
    }
  }
  form.querySelector('textarea').addEventListener('keydown',event=>{
    if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&event.keyCode!==229) {
      event.preventDefault();
      form.requestSubmit();
    }
  },{signal:lifecycle.signal});
  select.onchange=()=>load(Number(select.value)||null).catch(error);
  search.oninput=options;
  root.addEventListener('submit',event=>{
    if(event.target!==form)return;
    event.preventDefault();
    event.stopPropagation();
    const question=new FormData(form).get('question').trim();
    if(question) ask(question);
  },{signal:lifecycle.signal});
  root.addEventListener('click',async event=>{
    const button=event.target.closest('button');
    if(!button||!button.matches('[data-chat-clear],[data-question],[data-chat]')) return;
    event.stopPropagation();
    if(button.dataset.chat==='stop') {generation?.abort();return;}
    if(generation||loading) return;
    try {
      if(button.hasAttribute('data-chat-clear')) await load(null);
      if(button.dataset.question) {textarea.value=button.dataset.question;updateDraft();textarea.focus();}
      if(['regenerate','retry'].includes(button.dataset.chat)) await ask('',true);
      if(button.dataset.chat==='rename') {
        const title=prompt('Titolo della conversazione',list.find(item=>item.id===activeId)?.title??'');
        if(title?.trim()) {await api(url+'/'+activeId,'PATCH',{title:title.trim()});await refresh();}
      }
      if(button.dataset.chat==='delete'&&confirm('Eliminare questa conversazione?')) {
        const deleted=activeId;
        await api(url+'/'+deleted,'DELETE');
        if(!lifecycle.signal.aborted&&activeId===deleted) await load(null);
        await refresh();
      }
    } catch(err) {error(err);}
  },{signal:lifecycle.signal});
  textarea.value=window.sessionStorage.getItem(draftKey)??'';
  resizeComposer();
  welcome();
  refresh().then(()=>{
    if(lifecycle.signal.aborted||revision||generation||activeId) return;
    const saved=Number(window.sessionStorage.getItem(memoryKey));
    if(list.some(item=>item.id===saved)) return load(saved);
  }).catch(error);
  return ()=>{lifecycle.abort();generation?.abort();};
}
