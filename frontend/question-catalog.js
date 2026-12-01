import {icon} from './icons.js';

const catalog = [
  ['Panoramica','Indicatori e stato della casa',[],[
    'Quali dati sono disponibili per questa abitazione?','Quanti contatori risultano attivi?',
    'A quando risale l’ultimo aggiornamento?','Come si legge la copertura del periodo?',
    'Riassumi separatamente acqua, gas e spesa.','Quali segnalazioni sono ancora da leggere?']],
  ['Consumi','Consumi registrati e confronto',[
    'Come stanno andando i miei consumi?','Fammi un riepilogo della giornata.',
    'Come si confrontano i miei consumi con il periodo precedente?'],[
    'Analizza la mia abitazione.','Quali sono le informazioni più importanti di oggi?']],
  ['Acqua','Dati e ipotesi sul consumo idrico',[
    'Quanta acqua ho consumato oggi?','Quanta acqua ho consumato questo mese?',
    'Qual è il mio consumo medio giornaliero di acqua?',
    'Come posso ridurre il consumo di acqua?','Ho registrato consumi di acqua insoliti?','Confronta gli ultimi due mesi per l’acqua?'],
    ['Qual è il giorno in cui ho consumato più acqua?','Quali sono gli orari con più consumi di acqua, se sono disponibili dati orari?']],
  ['Gas','Volumi, tendenze e segnalazioni',[
    'Quanto gas ho consumato oggi?','Quanto gas ho consumato questo mese?',
    'Qual è il mio consumo medio di gas?','Come posso ridurre il consumo di gas?',
    'Quali variazioni anomale di gas sono state registrate?'],[
    'Come cambia il consumo di gas durante l’inverno?','Qual è stato il giorno con il consumo di gas maggiore?']],
  ['Costi','Stime basate su volumi e tariffe',[
    'Quanto sto spendendo questo mese?','Quanto spenderò presumibilmente a fine mese?',
    'Sto rispettando il mio budget?','Come posso migliorare il mio budget?'],
    ['Quanto costa il mio consumo medio giornaliero?','Quanto risparmierei riducendo i consumi del 10%?','Confronta le spese degli ultimi tre mesi.']],
  ['Casa virtuale','Viste del modellino ed eventi simulati',[],[
    'Mostrami la cucina.','Mostrami il bagno.','Mostrami il contatore dell’acqua.',
    'Mostrami il contatore del gas.','Mostrami l’impianto idrico.','Mostrami l’impianto del gas.',
    'Quale stanza registra più consumi simulati?','Riporta la casa alla visuale iniziale.']],
  ['Contatori','Stato, letture e segnalazioni',[],[
    'Mostra i dati del contatore dell’acqua.','Qual è l’ultima lettura del contatore del gas?',
    'Perché questo consumo è stato segnalato?','Spiegami l’ultima anomalia.']],
  ['Risparmio','Abitudini domestiche',[
    'Come posso ridurre i consumi domestici?',
    'Come posso risparmiare acqua?','Come posso ridurre i consumi di gas?'],[
    'Suggeriscimi tre modi per risparmiare acqua.','Suggeriscimi tre modi per ridurre i consumi di gas.','Crea un piano di risparmio personalizzato.','Come posso migliorare le mie abitudini?']],
  ['Storico','Serie registrate e confronti',[
    'Analizza i consumi idrici degli ultimi 365 giorni.'],[
    'Riassumi i consumi del mese in una tabella.','Mostrami un grafico dei consumi settimanali.',
    'Quali giorni presentano letture mancanti?','Come cambia il gas rispetto allo stesso periodo dell’anno precedente?',
    'Mostrami in tabella i consumi degli ultimi sette giorni.','Come distinguo una lettura cumulativa dal consumo?']],
  ['Previsioni','Stime e intervalli di variabilità',[
    'Quanto gas prevedi per i prossimi 7 giorni?','Quanta acqua userò secondo la previsione dei prossimi 7 giorni?'],[
    'Confronta la previsione dell’acqua con il consumo osservato nella scorsa settimana.',
    'Mostrami la previsione del gas per i prossimi 30 giorni in un grafico.',
    'Mostrami i valori previsti dell’acqua per i prossimi 30 giorni.',
    'Che cosa rappresenta la fascia di variabilità della previsione?',
    'Perché una previsione può differire dalle letture effettive?',
    'Di quanti giorni osservati disponiamo per la previsione?',
    'Stima il costo variabile del gas previsto per i prossimi 7 giorni.']],
  ['Informazioni generali','Concetti e spiegazioni',[],[
    'Come funziona un contatore dell’acqua?','Come funziona un contatore del gas?',
    'Che cosa significa metro cubo?','Come funziona il machine learning?','Che cos’è MQTT?',
    'Che cos’è un Digital Twin?','Come funziona M.A.I.A.?','Come si convertono i metri cubi d’acqua in litri?',
    'Qual è la differenza tra una tariffa variabile e un costo fisso?',
    'Come si interpreta una media calcolata sui soli giorni osservati?',
    'Perché i consumi attribuiti alle stanze possono essere diversi dai consumi totali?',
    'Spiegami la differenza tra un’anomalia statistica e una perdita verificata.']]
];

const categoryIcons={
  Panoramica:'house',Consumi:'analysis',Acqua:'water',Gas:'gas',Costi:'budget',
  'Casa virtuale':'house',Contatori:'meters',Risparmio:'check',Storico:'history',
  'Informazioni generali':'assistant',Previsioni:'analysis'
};

const normalize = text => text.toLocaleLowerCase('it').normalize('NFD').replace(/\p{M}/gu,'').trim();

export function mountQuestionCatalog(trigger, textarea, configured, recent=[]) {
  const dialog=document.createElement('dialog');
  dialog.className='question-catalog';
  dialog.setAttribute('aria-labelledby','question-catalog-title');
  dialog.innerHTML=`<form method="dialog" class="catalog-heading"><h2 id="question-catalog-title">Esplora le domande</h2><button class="secondary small" aria-label="Chiudi catalogo">Chiudi</button></form>
    <label class="sr-only" for="catalog-search">Cerca nel catalogo</label>
    <input id="catalog-search" name="query" type="search" autocomplete="off" placeholder="Cerca per parola o argomento…">
    <div class="catalog-results"></div>`;
  dialog.id='question-catalog';
  trigger.setAttribute('aria-controls',dialog.id);
  trigger.closest('form').after(dialog);
  const search=dialog.querySelector('input'), results=dialog.querySelector('.catalog-results');
  function filter() {
    const query=normalize(search.value);
    results.replaceChildren();
    let opened=false;
    const recommendations=configured?['Quanto gas ho consumato questo mese?','Mostrami il bagno.']:['Quanta acqua ho consumato oggi?','Quanto sto spendendo questo mese?'];
    const groups=query?catalog:[['Consigliate','',recommendations],['Recenti','',[...new Set(recent)].slice(0,4)],...catalog];
    for(const [name,description,local,model=[]] of groups) {
      const matches=[...local,...(configured?model:[])].filter(question=>normalize(name+' '+question).includes(query));
      if(!matches.length) continue;
      const group=document.createElement('details');
      const summary=document.createElement('summary');
      summary.innerHTML=icon(categoryIcons[name]??(name==='Recenti'?'history':'assistant'));
      summary.append(document.createTextNode(name));
      group.open=Boolean(query)||(!opened&&(configured||local.length>0));
      opened ||= group.open;
      group.append(summary);
      const note=document.createElement('p');
      note.textContent=description;
      if(note.textContent) group.append(note);
      for(const question of matches) {
        const option=document.createElement('button');
        option.type='button';
        option.className='catalog-question';
        const index=query?normalize(question).indexOf(query):-1;
        if(index<0) option.textContent=question;
        else {
          const mark=document.createElement('mark');
          mark.textContent=question.slice(index,index+query.length);
          option.append(question.slice(0,index),mark,question.slice(index+query.length));
        }
        option.onclick=()=>{
          textarea.value=question;
          textarea.dispatchEvent(new window.Event('input'));
          dialog.close('insert');
        };
        group.append(option);
      }
      results.append(group);
    }
    if(!results.children.length) results.textContent='Nessuna domanda corrisponde alla ricerca.';
  }
  search.addEventListener('input',filter);
  dialog.addEventListener('keydown',event=>{
    if(!['ArrowDown','ArrowUp'].includes(event.key)) return;
    const buttons=[search,...results.querySelectorAll('summary,details[open] button:not(:disabled)')];
    const next=buttons.indexOf(document.activeElement)+(event.key==='ArrowDown'?1:-1);
    if(buttons[next]) {event.preventDefault();buttons[next].focus();}
  });
  dialog.addEventListener('click',event=>{if(event.target===dialog) dialog.close();});
  dialog.addEventListener('close',()=>{
    trigger.setAttribute('aria-expanded','false');
    (dialog.returnValue==='insert'?textarea:trigger).focus();
  });
  trigger.onclick=()=>{
    dialog.returnValue='';
    search.value='';
    filter();
    dialog.showModal();
    trigger.setAttribute('aria-expanded','true');
    search.focus();
  };
}
