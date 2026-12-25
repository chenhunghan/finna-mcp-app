/** What the imitation says in each language. The client must not depend on any of it but `soon`, which is Finna's own sentence. */
export const WORDS = {
  fi: {
    login: "Kirjaudu", logout: "Kirjaudu ulos", wrong: "Tunnus tai PIN on väärä.", remember: "Muista minut 180 päivää", cards: "Kirjastokortit", selected: "valittu",
    due: "Eräpäivä", out: "Lainattu", left: "Uusimisia jäljellä", place: "Lainauspaikka", overdue: "Laina on myöhässä", renewed: "Uusittu", notRenewed: "Ei voitu uusia", reserved: "Aineistosta on varaus", noMore: "Uusimisraja täynnä",
    pickup: "Noutopaikka", created: "Tehty", expires: "Vanhenee", ready: "Noudettavissa, viimeistään", number: "Noutonumero", queue: "Sijainti jonossa", moving: "Matkalla noutopaikkaan", paused: "Tauolla",
    cancelled: "Varaus poistettu.", notCancelled: "Varausta ei voitu poistaa.", moved: "Varaus päivitetty.", notMoved: "Varausta ei voitu muuttaa.", placed: "Varaus onnistui.", already: "Sinulla on jo varaus tähän.", choose: "Valitse noutopaikka", noChange: "Ei muutosta",
    available: "saatavissa", next: "Lähin eräpäivä", total: "Maksut yhteensä", kind: "Kirja", returned: "Palautettu", balance: "Maksettavaa", type: "Tyyppi", late: "Myöhästymismaksu", blocked: "Lainausoikeutesi on estetty maksujen vuoksi.", odd: "Tiedot eivät täsmää.",
    loansTitle: "Lainat", holdsTitle: "Varaukset", feesTitle: "Maksut", historyTitle: "Aiemmat lainat", loansNone: "Ei lainoja.", holdsNone: "Ei varauksia.", feesNone: "Ei maksuja.", historyNone: "Ei aiempia lainoja.", end: "Lista päättyy", noShelves: "Ei saatavuustietoja",
    technical: "Sisäänkirjautuminen epäonnistui. Yritä uudestaan hetken kuluttua.", down: "Kirjaston järjestelmä ei vastaa.", historyOff: "Lainaushistoria ei ole päällä.", notOffered: "Toiminto ei ole käytössä tällä kortilla.", unsupported: "Kirjasto ei tarjoa tätä tietoa.",
    soon: "Tämän toiminnon voi suorittaa aikaisintaan % sekunnin kuluttua.", contact: "Kysy kirjastosta:",
  },
  sv: {
    login: "Logga in", logout: "Logga ut", wrong: "Fel kortnummer eller PIN.", remember: "Kom ihåg mig i 180 dagar", cards: "Bibliotekskort", selected: "vald",
    due: "Förfallodag", out: "Utlånad", left: "Förnyelser kvar", place: "Utlåningsställe", overdue: "Lånet är försenat", renewed: "Förnyat", notRenewed: "Kunde inte förnyas", reserved: "Materialet är reserverat", noMore: "Inga förnyelser kvar",
    pickup: "Hämtas från", created: "Skapad", expires: "Förfaller", ready: "Kan hämtas senast", number: "Hämtningsnummer", queue: "Plats i kön", moving: "På väg till avhämtningsplatsen", paused: "Pausad",
    cancelled: "Reservationen togs bort.", notCancelled: "Reservationen kunde inte tas bort.", moved: "Reservationen uppdaterades.", notMoved: "Reservationen kunde inte ändras.", placed: "Reservationen lyckades.", already: "Du har redan reserverat detta.", choose: "Välj avhämtningsställe", noChange: "Ingen ändring",
    available: "tillgängliga", next: "Närmaste förfallodag", total: "Avgifter sammanlagt", kind: "Bok", returned: "Återlämnad", balance: "Att betala", type: "Typ", late: "Förseningsavgift", blocked: "Din lånerätt är spärrad på grund av avgifter.", odd: "Uppgifterna stämmer inte.",
    loansTitle: "Lån", holdsTitle: "Reservationer", feesTitle: "Avgifter", historyTitle: "Tidigare lån", loansNone: "Inga lån.", holdsNone: "Inga reservationer.", feesNone: "Inga avgifter.", historyNone: "Inga tidigare lån.", end: "Listan slutar", noShelves: "Inga uppgifter",
    technical: "Inloggningen misslyckades. Försök igen om en stund.", down: "Bibliotekets system svarar inte.", historyOff: "Lånehistoriken är inte på.", notOffered: "Funktionen kan inte användas med kortet.", unsupported: "Biblioteket erbjuder inte detta.",
    soon: "Denna åtgärd kan endast utföras efter % sekunder.", contact: "Fråga biblioteket:",
  },
  "en-gb": {
    login: "Log in", logout: "Log out", wrong: "Wrong card number or PIN.", remember: "Remember me for 180 days", cards: "Library cards", selected: "selected",
    due: "Due date", out: "Borrowed", left: "Renewals left", place: "Borrowed at", overdue: "This loan is overdue", renewed: "Renewed", notRenewed: "Couldn't be renewed", reserved: "Someone has reserved it", noMore: "No renewals left",
    pickup: "Pickup library", created: "Made", expires: "Expires", ready: "Ready, pick up by", number: "Pickup number", queue: "Place in queue", moving: "On its way to the pickup library", paused: "Paused",
    cancelled: "Reservation deleted.", notCancelled: "The reservation couldn't be deleted.", moved: "Reservation updated.", notMoved: "The reservation couldn't be changed.", placed: "Your reservation was made.", already: "You already have a reservation for this.", choose: "Choose a pickup library", noChange: "No change",
    available: "available", next: "Next due", total: "Total fees", kind: "Book", returned: "Returned", balance: "To pay", type: "Type", late: "Late fee", blocked: "You can't borrow because of unpaid fees.", odd: "Something didn't match.",
    loansTitle: "Loans", holdsTitle: "Reservations", feesTitle: "Fees", historyTitle: "Earlier loans", loansNone: "No loans.", holdsNone: "No reservations.", feesNone: "No fees.", historyNone: "No earlier loans.", end: "The list ends", noShelves: "Nothing known",
    technical: "We cannot log you in at this time. Please try again later.", down: "The library's system isn't answering.", historyOff: "Loan history isn't on.", notOffered: "This card can't use that.", unsupported: "The library doesn't offer this.",
    soon: "This action can only be performed after % seconds.", contact: "Ask the library:",
  },
} as const;

export type Words = Record<keyof (typeof WORDS)["fi"], string>;
