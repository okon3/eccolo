// Where the data comes from, what the sums assume, and what is missing.
import { fullDate, number } from './format.js';
import { BOTHER, WALK } from './router.js';

const day = (text) => fullDate(new Date(`${text.length === 8 ? `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6)}` : text}T00:00:00Z`));

export function fillFacts(panel, network, count) {
  const { versions, first, kinds, downloaded, booked, peopleMoverUntil } = network;
  const last = new Date(Date.parse(first) + (kinds.length - 1) * 86_400_000).toISOString().slice(0, 10);
  const parts = [
    ['Gli orari', `Sono quelli che TPER pubblica come open data, scaricati il ${day(downloaded)}: Bologna nella versione del ${day(versions.gommagtfsbo)}, Ferrara del ${day(versions.gommagtfsfe)}, People Mover del ${day(versions.gtfsmex)}. Valgono dal ${day(first)} al ${day(last)}, per ${number(count)} fermate.`],
    ['In tempo reale', ['Nella prima vista il segno delle onde vuol dire che un satellite vede l’autobus: l’orario è quello di Hello Bus, il ', ['servizio di TPER', 'https://www.tper.it/content/hello-bus'], ', e si aggiorna da solo. Dove manca, l’orario è quello programmato. Se non lo vedi mai, il sito che stai usando non è collegato a Hello Bus e conosce solo gli orari programmati.']],
    ['La tua posizione', 'Serve solo a trovare la fermata più vicina e resta nel browser: non viene salvata né inviata. Quando c’è il tempo reale, a Hello Bus arrivano il codice della fermata e la linea, e nient’altro.'],
    ['Licenza', ['Orari TPER, rielaborati, con licenza ', ['Creative Commons Attribuzione 3.0 Italia', 'https://creativecommons.org/licenses/by/3.0/it/'], '. I file sono nella ', ['pagina open data di TPER', 'https://solweb.tper.it/web/tools/open-data/open-data.aspx'], '. Eccolo non è un sito di TPER.']],
    ['Come sono fatti i conti', `Partenza alla fermata all’ora scelta. Attese e cambi sono compresi, con ${WALK.change / 60} minuto per cambiare. Nella prima vista, tra due percorsi vince il più comodo se fa perdere pochi minuti: un cambio ne vale ${BOTHER.change / 60}. Tra due fermate si va a piedi fino a ${WALK.farthest} metri in linea d’aria, a ${number(WALK.speed * 3.6)} km/h, con il 30% di strada in più.`],
    ['Che cosa manca', `I treni, le deviazioni e gli scioperi. I ritardi ci sono solo per i prossimi autobus della prima vista. Le ${number(booked)} corse che partono solo su prenotazione non sono contate. L’orario del People Mover è pubblicato fino al ${day(peopleMoverUntil)}: dopo, si ripete quello dell’ultima settimana. Fiumi, ferrovie e muri non fermano chi cammina: qualche tratto a piedi può essere più lungo.`],
  ];
  panel.replaceChildren(
    ...parts.flatMap(([title, text]) => {
      const heading = document.createElement('h2');
      heading.textContent = title;
      const body = document.createElement('p');
      for (const piece of [text].flat()) {
        if (typeof piece === 'string') body.append(piece);
        else {
          const link = document.createElement('a');
          [link.textContent, link.href] = piece;
          body.append(link);
        }
      }
      return [heading, body];
    }),
  );
}
