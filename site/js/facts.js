// Where the data comes from, what the sums assume, and what is missing.
import { fullDate, number } from './format.js';
import { WALK } from './router.js';

const day = (text) => fullDate(new Date(`${text.length === 8 ? `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6)}` : text}T00:00:00Z`));

export function fillFacts(panel, network, count) {
  const { versions, first, kinds, downloaded, booked, peopleMoverUntil } = network;
  const last = new Date(Date.parse(first) + (kinds.length - 1) * 86_400_000).toISOString().slice(0, 10);
  const parts = [
    ['Gli orari', `Sono quelli che TPER pubblica come open data, scaricati il ${day(downloaded)}: Bologna nella versione del ${day(versions.gommagtfsbo)}, Ferrara del ${day(versions.gommagtfsfe)}, People Mover del ${day(versions.gtfsmex)}. Valgono dal ${day(first)} al ${day(last)}, per ${number(count)} fermate.`],
    ['Licenza', ['Orari TPER, rielaborati, con licenza ', ['Creative Commons Attribuzione 3.0 Italia', 'https://creativecommons.org/licenses/by/3.0/it/'], '. I file sono nella ', ['pagina open data di TPER', 'https://solweb.tper.it/web/tools/open-data/open-data.aspx'], '. Questo non è un sito di TPER.']],
    ['Come sono fatti i conti', `Partenza alla fermata all’ora scelta. Attese e cambi sono compresi, con ${WALK.change / 60} minuto per cambiare. Tra due fermate si va a piedi fino a ${WALK.farthest} metri in linea d’aria, a ${number(WALK.speed * 3.6)} km/h, con il 30% di strada in più.`],
    ['Che cosa manca', `I treni, i ritardi e il traffico. Le ${number(booked)} corse che partono solo su prenotazione non sono contate. L’orario del People Mover è pubblicato fino al ${day(peopleMoverUntil)}: dopo, si ripete quello dell’ultima settimana. Fiumi, ferrovie e muri non fermano chi cammina: qualche tratto a piedi può essere più lungo.`],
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
