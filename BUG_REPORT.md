# Difetti riprodotti in M.A.I.A. Extraordinary Edition

Baseline di riferimento `d6f9271`, checkout iniziale pulito. Le prove usano account demo e database temporanei. Gli stati generativi sono riprodotti con fixture controllate.

## AI-01 · Risposta del modello troncata registrata come completa

- **Gravità** alta.
- **Riproduzione** inviare una domanda a un provider di prova che emette un frammento di testo e chiude lo stream senza un evento terminale. Consultare lo stato della risposta nello stream e ricaricare la conversazione.
- **Causa** la lettura del provider usciva normalmente quando il socket chiudeva. Il gestore interpretava qualunque testo ricevuto come una risposta completa.
- **Soluzione** il trasporto richiede un motivo di terminazione, segnala gli errori del provider per categoria e chiude la connessione su cancellazione. Il browser indica l’eventuale testo parziale e consente di rigenerare il turno. La domanda resta salvata.
- **Regressione** `test_ai_health_requires_session_and_verifies_actual_stream` e `test_provider_truncation_keeps_question_and_regeneration_saves_artifacts`.
- **Stato** corretto.

## AI-02 · Messaggi lunghi tagliati prima dell’invio al modello

- **Gravità** media.
- **Riproduzione** inviare un messaggio di 1.700 caratteri con un dettaglio dopo il carattere 1.400 e osservare il payload ricevuto dal provider di prova.
- **Causa** il budget applicava lo stesso taglio di 1.400 caratteri a utente e assistente, mentre API e composer accettavano 2.000 caratteri.
- **Soluzione** i messaggi utente nella finestra recente mantengono il limite completo. Il budget circoscrive i turni, le risposte storiche e i riferimenti precedenti.
- **Regressione** `test_provider_truncation_keeps_question_and_regeneration_saves_artifacts` verifica il payload integrale.
- **Stato** corretto.

## AI-03 · Grafici e azioni degli strumenti rimossi alla riapertura

- **Gravità** media.
- **Riproduzione** chiedere al modello di mostrare una stanza usando il provider di prova, aprire la risposta e ricaricare la conversazione. La risposta rimane, mentre il controllo per la stanza scompare. La scheda report non veniva renderizzata neppure durante la risposta.
- **Causa** azioni, PDF e serie erano eventi di stream effimeri. La persistenza comprendeva solo i campi ruolo e testo.
- **Soluzione** salvare gli artefatti strutturati con la risposta in una transazione. Lo stesso renderer gestisce risposte live e ripristinate.
- **Regressione** `test_provider_truncation_keeps_question_and_regeneration_saves_artifacts` verifica il ripristino dell’azione.
- **Stato** corretto.

## AI-04 · La navigazione eliminava la bozza

- **Gravità** media.
- **Riproduzione** scrivere una domanda, aprire Storico e tornare a MAIA AI.
- **Causa** la ricostruzione della vista sostituiva la textarea. La sottomissione azzerava la bozza anche prima dell’accettazione HTTP.
- **Soluzione** bozza di sessione separata per abitazione, eliminata all’uscita dall’account. L’invio cancella la bozza quando il server accetta la domanda.
- **Regressione** `scripts/browser-check.mjs` verifica il ritorno alla bozza e la pulizia dopo l’accettazione.
- **Stato** corretto.

## AI-05 · Il confronto con l’anno precedente perdeva parte dei dati

- **Gravità** media.
- **Riproduzione** richiedere allo strumento due periodi annuali consecutivi. Un periodo che iniziava più di 366 giorni fa veniva rifiutato, benché l’analisi disponga di due anni di letture.
- **Causa** il limite di ampiezza della singola interrogazione coincideva con il limite di anzianità dei dati consultabili.
- **Soluzione** ampiezza massima di 366 giorni per intervallo e finestra consultabile di due anni nelle conversazioni. Le date senza lettura restano valori mancanti.
- **Regressione** `test_ai_comparison_includes_previous_year`.
- **Stato** corretto.

## UI-01 · Modello di accesso vuoto con WebGL indisponibile

- **Gravità** bassa.
- **Riproduzione** aprire la pagina di accesso con WebGL2 disattivato. Il riquadro di presentazione del modello non mostra l’abitazione.
- **Causa** la scena veniva nascosta quando falliva l’inizializzazione.
- **Soluzione** la planimetria decorativa viene calcolata dalla stessa geometria di base. È visibile durante il caricamento, quando WebGL è indisponibile e dopo la perdita del contesto.
- **Regressione** `scripts/browser-check.mjs` apre anche l’accesso con WebGL2 disattivato.
- **Stato** corretto.

## WS-01 · Connessione inattiva rimasta in esecuzione dopo la chiusura del browser

- **Gravità** alta.
- **Riproduzione** eseguire il collaudo browser con il simulatore automatico disattivato. Chiudere la scheda autenticata e terminare FastAPI. Il log resta su `Waiting for background tasks to complete`.
- **Causa** il ciclo WebSocket interrogava il database a intervalli regolari e rilevava il client assente soltanto tentando un invio. Con letture stabili, l’invio successivo poteva non avvenire.
- **Soluzione** il ciclo attende il messaggio di disconnessione tra un controllo e il successivo, con la stessa cadenza massima di tre secondi.
- **Regressione** il collaudo Chromium chiude il browser con telemetria inattiva e attende la terminazione di FastAPI.
- **Stato** corretto.
