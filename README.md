# Eccolo

Quando passa il prossimo autobus a Bologna e a Ferrara, e fin dove ti porta.

**[eccolo.web.app](https://eccolo.web.app)**

![Da Irnerio a Santa Rita con il 94 e il 14: l'elenco dei cambi a sinistra, le due linee colorate sulla mappa](docs/percorso-computer.webp)

Tocca la fermata da cui parti, poi quella dove vuoi andare. Eccolo ti dice quale autobus prendere, dove scendere e a che ora arrivi, contando anche le attese e i pezzi a piedi. Se sei già in strada, "Dove sono" trova la fermata più vicina. Con "Condividi" mandi a qualcuno il percorso che stai guardando.

*In English: a map of the buses in Bologna and Ferrara, Italy. Tap where you are and where you're going, and it tells you what to catch.*

<p align="center">
  <img src="docs/percorso-telefono.webp" width="32%" alt="Un percorso con un cambio, sul telefono">
  <img src="docs/mappa-del-tempo.webp" width="32%" alt="Mappa del tempo alle 22:30, con Piazza Maggiore al centro">
  <img src="docs/troviamoci.webp" width="32%" alt="Troviamoci: tre persone partono da fermate diverse e si vedono a Porta San Vitale">
</p>

## Le altre viste

**Mappa del tempo** mette ogni fermata a una distanza che dipende dai minuti che servono per arrivarci. Premi play e guarda la città allargarsi la sera, quando gli autobus sono meno.

**Troviamoci** è per quando siete in posti diversi, fino a cinque, e dovete decidere dove vedervi. Trova la fermata a cui l'ultimo arriva prima.

**Ultimo per casa** parte dall'ora in cui vuoi rientrare. Tocchi il posto in cui sei e ti dice qual è l'ultimo autobus buono.

**Una giornata** fa scorrere in un minuto tutti gli autobus, dalle quattro del mattino alle quattro del mattino dopo.

Lo sfondo è il cielo di Bologna a quell'ora, con l'alba e il tramonto di oggi.

## Provarlo sul tuo computer

Serve [Node](https://nodejs.org) 20 o più recente. Non ci sono pacchetti da installare.

```
git clone https://github.com/okon3/eccolo.git
cd eccolo
npm start
```

Poi apri http://localhost:4290.

`npm run dati` scarica gli orari nuovi da TPER e rifà i file in `site/data/`. `npm test` controlla i calcoli, `npm run prova` apre Chrome e usa il sito con mouse, tastiera e dita simulate.

## Come funziona

I percorsi li calcola il browser, senza chiedere niente a un server. Gli orari di tutta la stagione stanno in un file da 140 KB, e un Web Worker li scorre con il [Connection Scan](https://arxiv.org/abs/1703.05997), un algoritmo pensato per i trasporti pubblici ([`router.js`](site/js/router.js)). La mappa è disegnata in WebGL 2 ([`painter.js`](site/js/painter.js)). Il resto è JavaScript semplice, senza framework e senza compilazione.

Se lo avvii sul tuo computer vedi anche ritardi e anticipi, che il server locale chiede a Hello Bus di TPER. Online ci sono gli orari programmati.

## Dati e crediti

Orari e fermate vengono dagli [open data di TPER](https://solweb.tper.it/web/tools/open-data/open-data.aspx), con licenza [CC BY 3.0 Italia](https://creativecommons.org/licenses/by/3.0/it/), e qui sono rielaborati. Eccolo è un progetto personale e non ha legami con TPER.

Il carattere è [Encode Sans](https://github.com/thundernixon/Encode-Sans), con licenza [SIL Open Font 1.1](site/fonts/LICENSE.txt).
