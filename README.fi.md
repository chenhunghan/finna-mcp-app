# finna-mcp-app: MCP-palvelin kirjastotilille (Finna, Helmet)

[In English](README.md)

Kysy tekoälyavustajaltasi perheen kirjastokirjoista: *"Mitkä kirjat pitää palauttaa tällä viikolla?"*, *"Uusi kaikki lainat"*, *"Onko mitään noudettavana?"*, *"Löytyykö kirjastosta mitään tulivuorista?"*. finna-mcp-app on maksuton MCP-palvelin, joka yhdistää avustajan, kuten Clauden, ChatGPT:n tai Musen, omaan kirjastotiliisi Helmetissä, Vaskissa, Heilissä tai [muussa yleisessä kirjastossa](src/catalogue/libraries.json), jolla on oma Finna-sivusto. Käytät ohjelmaa itse, joko omalla maksuttomalla Cloudflare-tililläsi tai omalla tietokoneellasi. [Myös lasten kortit](#lasten-kortit-ja-muistutukset), ja muistutus ennen eräpäivää.

> **Epävirallinen.** Ohjelma ei ole Finnan, Kansalliskirjaston tai minkään kirjaston tekemä, hyväksymä tai niihin yhteydessä.

> **Uusi ja tuskin kokeiltu.** Kirjautuminen ja tilin sivujen avaaminen on nähty oikealla Helmet-tilillä joulukuussa 2026. Muuta ei ole tarkistettu oikeassa kirjastossa. **Varaaminen ja sen katsominen, missä kirjastossa kirja on hyllyssä, eivät ehkä toimi:** Helmetin sivusto esti sivun, jota molemmat tarvitsevat. [Lue lisää](#mitä-on-kokeiltu).

## Lue ensin: Finnan käyttöehdot

Jokaisen kirjaston Finna-sivustolla on käyttöehdot. Kirjautumista vaativista sivuista niissä sanotaan:

> Palvelun kirjautumista edellyttävien toimintojen automaattinen käyttäminen (mukaan lukien "robot-", "spider-", "scraper-" ja "offline reader-" ohjelmistot) on kielletty.

Lainaus on [Finnan julkaiseman ohjelmiston](https://github.com/NatLibFi/NDL-VuFind2/blob/dev/themes/finna2/templates/content/terms_fi.phtml) suomenkielisistä ehdoista, luettu joulukuussa 2026. Oman kirjastosi sivu ratkaisee: Helmetissä se on [helmet.finna.fi/Content/terms](https://helmet.finna.fi/Content/terms).

Emme väitä, että ehdot sallivat sen, mitä tämä ohjelma tekee. Kirjastosi voi rajoittaa käyttöäsi. Ajastettu tehtävä, kuten päivittäinen yhteenveto, on lähempänä automaattista käyttöä kuin yksittäinen kysymys. Päätä itse tai kysy kirjastostasi.

Ohjelma toimii näin, jotta se pysyisi lähellä sitä, että yksi ihminen käyttää omaa tiliään:

- **Se ei tee mitään itsestään.** Se avaa tilisi vain, kun avustajasi kysyy jotakin: sinun pyynnöstäsi, omasta aloitteestaan tai ajastetussa tehtävässä, jonka olet ottanut käyttöön. Se ei itse tarkista mitään taustalla, ei hae mitään etukäteen eikä pidä kirjautumista yllä.
- **Yksi sivu kerrallaan,** sekunnin välein, ja vain ne sivut, jotka kysymykseesi tarvitaan. Enintään 60 kysymystä tunnissa.
- **Se kertoo, mikä se on:** jokaisessa pyynnössä on ohjelman nimi ja versio, mutta ei mitään sinusta.
- **Se muuttaa jotakin vasta kahden vaiheen jälkeen.** Ensimmäinen näyttää, mikä muuttuisi. Toinen tekee sen, kerran.
- **Se odottaa, kun Finna pyytää.** Finna voi vastata juuri alkaneelle käynnille esimerkiksi: "Tämän toiminnon voi suorittaa aikaisintaan 10 sekunnin kuluttua." Silloin ohjelma odottaa sen ajan, enintään puoli minuuttia, ja pyytää samaa sivua kerran uudelleen. Kirjautumista tai muutosta se ei koskaan lähetä toista kertaa.
- **Jos sivusto estää sen muulla tavalla, rajoittaa sitä tai pyytää todistamaan, ettet ole robotti, se pysähtyy tunniksi** ja kertoo siitä sekä paikan, jonka kautta pyyntö kulki, jos se tiedetään. Se ei koskaan yritä kiertää estoa. Jos sivusto estää vain kirjan oman sivun, lainasi näkyvät silti.

Aineistohaku on erillinen. Se käyttää Finnan [avointa rajapintaa](https://www.kiwi.fi/spaces/Finna/pages/51842373), jota saa käyttää kuka tahansa, ja toimii ilman kirjautumista.

## Lasten kortit ja muistutukset

Yksi kirjautuminen voi näyttää koko perheen kortit. Lapsille ei tarvita omia kirjautumisia.

1. Kirjaudu omalla kortillasi kirjastosi Finna-sivustolle, esimerkiksi osoitteessa [helmet.finna.fi](https://helmet.finna.fi).
2. Avaa siellä **Kirjastokortit** ja lisää jokaisen lapsen kortti: numero ja PIN-koodi.
3. Anna kortille lapsen nimi. Avustajasi käyttää näitä nimiä.

Muuta ei tarvita: avustajasi löytää uudet kortit, kun se seuraavan kerran katsoo tiliäsi. Kysy sitten vaikka *"Mitä Annalla on lainassa?"* tai pyydä *"Uusi kaikki Annan kortin lainat"*.

**Muistutus ennen eräpäivää.** Ohjelma ei lähetä itse mitään, joten tee avustajaasi ajastettu tehtävä, jos se osaa niitä. Esimerkiksi:

```text
Katso joka päivä kello 17 perheen kaikki kirjastokortit. Kerro, mitkä lainat erääntyvät 3 päivän sisällä, mitkä varaukset ovat noudettavissa ja onko maksuja. Ehdota uusimista, jos lainan voi uusia. Jos jotakin korttia ei voitu lukea, sano se.
```

Kerran päivässä riittää. Ajastettu tehtävä on lähempänä automaattista käyttöä, jonka [Finnan käyttöehdot](#lue-ensin-finnan-käyttöehdot) kieltävät, kuin yksittäinen kysymys. Päätät siis itse.

Useaa korttia samalla tilillä ei ole vielä kokeiltu oikeassa kirjastossa. Vertaa ensimmäistä vastausta kirjastosi omaan sivustoon ja pidä kirjaston omat muistutukset päällä.

## Mitä se osaa

| Kysyt | Se käyttää |
|---|---|
| Tilisi kaikkien korttien lainat ja eräpäivät | `library_loans` |
| Varaukset: mikä on noudettavissa ja missä | `library_reservations` |
| Aineistohaku, ja missä kirja on hyllyssä | `library_search`, `library_availability` |
| Yksi teos: kuka sen on kirjoittanut ja kääntänyt, mistä se kertoo ja missä kirjastoissa sitä on Finnan tietojen mukaan | `library_title` |
| Joidenkin tai kaikkien lainojen uusiminen | `library_renew` |
| Varaaminen, varauksen poistaminen, noutopaikan vaihto | `library_reserve`, `library_cancel_reservation`, `library_change_pickup` |
| Maksut | `library_fees` |
| Aiemmat lainat, jos olet ottanut lainaushistorian käyttöön Finnassa | `library_history` |
| Mihin kirjastoon olet kirjautunut | `library_account` |

Uusimisen, varauksen ja poiston lähettää vain `library_confirm`, koodilla joka toimii kerran. Avustajasi pitäisi kysyä sinulta ennen sitä. Palvelin ei voi tarkistaa, kysyikö se, joten älä anna avustajallesi pysyvää lupaa käyttää työkalua `library_confirm`.

Ohjelma ei maksa maksuja eikä vaihda PIN-koodiasi, osoitettasi tai viestiasetuksiasi. Tee ne kirjastosi omalla sivustolla.

### Mitä on kokeiltu

**Oikeassa kirjastossa:** kirjautuminen Helmetiin, tilin sivujen avaaminen ja uloskirjautuminen, joulukuussa 2026.

**Vain omalla Finnan jäljitelmällämme, joka on tehty Finnan julkaiseman ohjelmiston mukaan:** kaikki muu. Siis myös se, lukeeko ohjelma jokaisen lainan oikein, kortin vaihtaminen, kaikki muutokset, odottaminen Finnan pyynnöstä ja kaikki muut kirjastot. Jos jokin näyttää väärältä, luota kirjastosi omaan sivustoon ja [kerro meille](https://github.com/chenhunghan/finna-mcp-app/issues), mutta ilman nimiä, kirjojen nimiä tai korttien numeroita.

**Kirjan oma sivu.** Varaaminen ja hyllytiedot tarvitsevat sitä, ja Helmetin sivusto esti sen. Todennäköinen syy on, että Finna voi pyytää uutta käyntiä odottamaan muutaman sekunnin, ennen kuin se näyttää kirjojen tietoja. Siksi ohjelma nyt odottaa, kun Finna niin sanoo. Kukaan ei ole vielä nähnyt, auttaako se. Jos kirjastosi estää sivun silti, avustajasi antaa kirjan osoitteen, ja teet varauksen siellä itse.

## Cloudflaressa

Kaikille avustajille, myös verkossa ja puhelimessa. Cloudflaren maksuton taso riittää. Ensimmäinen alla olevalla painikkeella tehty palvelin on toiminut joulukuusta 2026.

Tarvitset maksuttoman [Cloudflare](https://dash.cloudflare.com/sign-up)-tilin ja maksuttoman [GitHub](https://github.com/signup)-tilin. Cloudflare tekee GitHubiin oman kopiosi tästä ohjelmasta, ja palvelimesi toimii siitä.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chenhunghan/finna-mcp-app)

1. Paina **Deploy to Cloudflare**, kirjaudu sisään ja yhdistä GitHub, kun sivu pyytää.
2. Anna kopion (repository) nimeksi `finna-mcp-app-deployment` ja valitse **Create private Git repository**.
3. Kirjoita kohtaan **OWNER_PIN** uusi PIN-koodi, jonka vain sinä tiedät, vähintään 4 merkkiä. Ei kirjastokorttisi koodia. Jätä kaikki muu ennalleen ja paina **Deploy**.
4. Avaa palvelimesi osoite, `https://finna-mcp-app.<sinä>.workers.dev`. Se näyttää, miten lisäät sen avustajaasi.
5. Avustajasi avaa sivun palvelimellasi. Anna siellä PIN-koodisi, valitse kirjastosi ja kirjaudu kortillasi.
6. Ota päivitykset käyttöön: avaa palvelimesi ensimmäiseltä sivulta **Asetukset** ja sitten **Automaattiset päivitykset**. GitHub avautuu valmiiksi täytettynä. Paina **Commit changes**.

### Päivitykset

Kopiosi katsoo kerran päivässä, onko uutta versiota, ja Cloudflare päivittää sitten palvelimesi. PIN-koodisi, kirjautumisesi kirjastoon ja avustajasi säilyvät. Jos haluat päivittää heti, avaa kopiosi GitHubissa ja sitten *Actions* → **Update finna-mcp-app** → *Run workflow*.

Se, joka hallitsee tätä projektia, voi silloin muuttaa ohjelmaa, jolla on kirjautumisesi kirjastoon. Ota päivitykset käyttöön vain, jos luotat siihen. Ilman niitä palvelimesi pysyy sellaisena kuin se on, myös silloin, kun Finna muuttuu ja ohjelma lakkaa toimimasta.

### Poistaminen

Lopeta ensin kirjautuminen kirjastoon: **Asetukset** → **Kirjautuminen kirjastoon** → **Poista se**. Poista sitten Worker Cloudflaresta ja kopiosi GitHubista.

## Omalla tietokoneella

Avustajille, jotka toimivat samalla koneella, kuten Claude Desktop, Claude Code ja Codex. Ohjelma ei ole vielä npm:ssä, joten kokoat sen itse. Tarvitset [Node.js:n](https://nodejs.org) version 22.19 tai uudemman ja [Gitin](https://git-scm.com).

1. Suorita päätteessä:

   ```sh
   git clone https://github.com/chenhunghan/finna-mcp-app.git
   cd finna-mcp-app
   npm ci
   npm run build:local
   ```
2. Lisää ohjelma avustajaasi. Kirjoita `/path/to`-osan tilalle sen kansion koko polku, jossa suoritit `git clone`:
   - **Claude Code:** `claude mcp add --scope user library -- node /path/to/finna-mcp-app/dist/local/index.js`
   - **Codex:** `codex mcp add library -- node /path/to/finna-mcp-app/dist/local/index.js`
   - **Claude Desktop:** avaa *Settings → Developer → Edit Config*, lisää tämä ja käynnistä Claude uudelleen:

     ```json
     {
       "mcpServers": {
         "library": { "command": "node", "args": ["/path/to/finna-mcp-app/dist/local/index.js"] }
       }
     }
     ```
3. Suorita `node dist/local/index.js setup` tai kysy avustajaltasi lainoistasi. Selaimeen avautuu sivu. Valitse siinä PIN-koodi tälle ohjelmalle ja kirjaudu sitten kirjastoosi.

`node dist/local/index.js reset` poistaa PIN-koodin ja kirjautumisen tietokoneelta.

Täällä ei ole automaattisia päivityksiä. Kun haluat uuden version, suorita samassa kansiossa `git pull`, `npm ci` ja `npm run build:local` ja käynnistä avustajasi uudelleen.

## Kortin numero ja PIN-koodi

- Kirjoitat ne vain ohjelman omalle sivulle, et koskaan keskusteluun.
- Niitä käytetään kerran, kun ohjelma kirjautuu valitsemaasi kirjastoon, eikä niitä säilytetä. Ne lähetetään vain sen kirjaston omaan finna.fi-osoitteeseen.
- Talteen jää kirjautuminen, jonka Finna antaa valinnalla "Muista kirjautumiseni", salattuna. Finna päättää, kuinka kauan se kestää. Kun se päättyy, avustajasi antaa linkin, josta kirjaudut uudelleen.
- Kortin numero ei koskaan näy vastauksissa. Kortista käytetään sen nimeä Finnassa tai numeron kahta viimeistä merkkiä.
- Kun kirjautumisia on ollut 5 tunnissa tai 10 päivässä, ohjelma pyytää odottamaan, koska liian moni väärä PIN-koodi voi lukita kortin.

## Hyvä tietää

- **Se, mitä kysyt, menee avustajasi yritykselle,** aivan kuin olisit liittänyt sen keskusteluun. Myös lasten lainaamien kirjojen nimet.
- **Finna näyttää yhden kortin kerrallaan.** Kun ohjelma katsoo toista korttia, Finna näyttää sen myös selaimessasi. Lopuksi ohjelma vaihtaa kortin takaisin, paitsi jos kirjasto juuri hylkäsi sen PIN-koodin.
- **Varaaminen voi maksaa.** Jotkin kirjastot veloittavat noutamatta jääneestä varauksesta.
- **"En tiedä, onnistuiko se."** Jos kirjaston vastaus muutokseen katoaa matkalla, avustajasi kertoo sen, eikä mitään lähetetä uudelleen. Tarkista asia kysymällä lainojasi tai varauksiasi.
- **"Ei voitu lukea" ei tarkoita "ei mitään".** Jos kirjaston järjestelmä ei toimi, avustajasi saa kirjaston oman viestin eikä tyhjää listaa. Joidenkin kirjastojen järjestelmä voi kuitenkin pettää niin, ettei Finna huomaa sitä. Silloin Finna itse sanoo, ettei sinulla ole lainoja, ja niin sanoo tämäkin ohjelma. Jos se yllättää, kysy myöhemmin uudelleen.
- **Joitakin varauksia ei voi tehdä täällä,** esimerkiksi sarjan yhtä osaa. Tee ne kirjaston omalla sivulla.
- **Voit lopettaa kirjautumisen** ohjelman asetuksissa, osoitteessa `/settings`, tai Finnan omalla profiilisivulla.
- **Unohtuiko PIN-koodi?** Avaa Cloudflaressa oma Workerisi, sitten **Settings** ja **Variables and Secrets**, ja vaihda `OWNER_PIN`. Tietokoneella suorita `reset` ja kirjaudu uudelleen.

[SECURITY.md](SECURITY.md) kertoo englanniksi, miten tietosi on suojattu.

## Kaikille avoin palvelin

Samassa koodissa on myös julkinen palvelin, jota kuka tahansa voi käyttää ilman PIN-koodia. Se hakee vain Finnan avoimista aineistotiedoista, eikä sillä ole kenenkään kirjastokortin tietoja: se ei näe lainoja, varauksia eikä sitä, mitä hyllyssä on. Oma kopiosi ei ole sellainen, eikä mikään asetus tee siitä sellaista. Julkisen palvelimen rajoitukset ovat kaikille yhteiset, joten ruuhka-aikana hakua voi joutua odottamaan. Mitä se säilyttää ja mitä ei: [SECURITY.md](SECURITY.md#the-public-server) (englanniksi). Ohje sellaisen ylläpitoon: [wrangler.public.jsonc](wrangler.public.jsonc) (englanniksi).

## Kysymyksiä ja vastauksia

### Onko Finnalle tai Helmetille MCP-palvelinta?

Tämä on sellainen, epävirallinen. Se on tehty Helmetin, Vaskin, Heilin ja [muiden Finnaa käyttävien yleisten kirjastojen](src/catalogue/libraries.json) tileille. Se on uusi: katso, [mitä on kokeiltu](#mitä-on-kokeiltu).

### Miten kysyn lainoistani Claudelta tai ChatGPT:ltä?

Lue ensin [Finnan käyttöehdoista](#lue-ensin-finnan-käyttöehdot). Ota sitten palvelin käyttöön, yhdistä avustajasi ja kysy: *"Mitkä kirjat pitää palauttaa tällä viikolla?"* Claude Desktop, Claude Code ja Codex voivat käyttää palvelinta [omalla tietokoneellasi](#omalla-tietokoneella). ChatGPT ja Muse sekä Claude verkossa tai puhelimessa tarvitsevat sen [Cloudflaressa](#cloudflaressa).

### Mitä se maksaa?

Ohjelma on maksuton, sen lähdekoodi on avoin, ja Cloudflaren maksuton taso riittää. Avustajasi tarjoaja päättää, voitko lisätä siihen oman MCP-palvelimen.

## Lisenssi

[MIT](LICENSE). Kirjojen tiedot tulevat [Finnasta](https://finna.fi), lisenssillä [CC0](https://creativecommons.org/publicdomain/zero/1.0/deed.fi). Ne ovat Finnassa mukana olevien kirjastojen ja muiden organisaatioiden tuottamia, ja osa on peräisin OCLC:ltä.
