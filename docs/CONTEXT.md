# rate-wave — kontekst aplikacji oceniania

> **Zmiana nazwy 2026-10-30.** Projekt wcześniej nosił roboczą nazwę **music-rater**; pCloud appka („rate-wave", `client_id=8imNt7HXdPm`) zarejestrowana pod finalną nazwą, ale niektóre artefakty rzeczywiste **zachowały starą nazwę i nie podlegają rename**:
> - POPM owner `music-rater@local` zapisany w tagach plików testowych podczas T3–T7 (raz zapisany w MP3 = trwały identyfikator) — nowy owner dla docelowej wersji: **`rate-wave@local`**;
> - katalog `music-rater-test` na koncie pCloud (istnieje pod tą nazwą);
> - schowki `.scratch/music-rater-target/` (gitignored archiwum robocze, przemianowane na `.scratch/rate-wave-target/`);
> - w docs/spec.md i research/ — część odwołań do „music-rater" to zapisy stanu z okresu testów; **baza IDB nosi nazwę `rate-wave` v1** (kod z biletem 01).
>
> To zapisy stanu rzeczywistego z okresu testów, nie literówka. Kontekst owner-policy: `research/sample-file-tag-audit.md`.

Aplikacja służy do słuchania i oceniania jednej bazy nagrań dyktafonowych (ok. 3000 MP3). Katalog terminów używanych w decyzjach i specyfikacji.

## Język

**Utwór (Track)**:
Pojedynczy plik MP3 rozpoznawalny niezależnie od urządzenia — przez klucz `'local|' + ścieżka względna` albo `'pcloud|' + fileid`. Kolejki odtwarzania, cache, sortowanie — wszystko odnosi się do Utworu.
_Avoid_: plik, MP3 (w dyskusji pojęciowej)

**Źródło (Source)**:
Skąd pochodzą Utwory: katalog lokalny FSA albo katalog na koncie pCloud. W MVP dopuszczalne, by istniało tylko jedno Źródło — pCloud.
_Avoid_: backend, magazyn, katalog (tamto oznacza folder)

**Ocena (Rating)**:
Wartość 1–5 gwiazdek; zapisywana w tagu ID3v2.3 POPM zawsze do ramki w konwencji Windows Media Player (owner „Windows Media Player 9 Series"); brak oceny = brak ramki. Źródłem prawdy Oceny zawsze jest tag w pliku. Przy odczycie z wielu ramek ramka WMP wygrywa, a gdy jej brak — najwyższa z ocen cudzych programów; w UI zawsze pokazywana jest dokładnie jedna Ocena.
_Avoid_: gwiazdka, like, punktacja, druga ocena

**Cache ocen (Rating Cache)**:
Wartość pochodna Oceny w IndexedDB (per Utwór: 1–5 albo null) — służy listowaniu, filtrowaniu i sortowaniu bez parsowania tysięcy tagów. Podporządkowany tagowi; aktualizowany razem z tagiem; unieważniany przez walidację Fingerprintu.
_Avoid_: baza ocen, źródło ocen

**BPM (Tempo)**:
Tempo Utworu wystukane w playerze (TAP; od 3 tapnięć średnia z maksymalnie 4 ostatnich interwałów, ±1 BPM; pauza > 2 s zaczyna nową próbę) i zapisane w ID3v2.3 jako `TXXX` o description `bpm` (wartość całkowita, Latin-1). Jak Ocena: źródłem prawdy jest tag w pliku, a kopia w Cache ocen (pole `bpm`) służy kolumnie Tempo i sortowaniu; zapis idzie tym samym rewrite+upload co Ocena i unieważnia Fingerprint.
_Avoid_: BPM w bazie, metadane lokalne

**Fingerprint**:
Tani zestaw metadanych pliku (`size + lastModified` lokalnie; `size + modified` w pCloud) służący do testu tożsamości Utworu; rozbieżność unieważnia rekord cache (oceny i ReplayGain).
_Avoid_: hash, sygnatura

**Walidacja per-odczyt (Read-time Validation)**:
Sprawdzanie świeżości przy każdym sięgnięciu do rekordu (porównanie Fingerprintu), bez globalnego TTL. Model unieważniania dla listingu, cache ocen i cache ReplayGain.
_Avoid_: timeout cache, TTL

**Sesja (Session State)**:
Stan kontynuacji między wizytami na jednym urządzeniu: otwarte Źródło, ostatni Utwór, pozycja odtwarzania. Należy do urządzenia; nie jest synchronizowana ponad to, co żyje w plikach pCloud.
_Avoid_: login, konfiguracja

**Pełny powrót (Full Restore)**:
Po ponownym wejściu aplikacja przywraca wszystko: Źródła, bibliotekę z cache, ostatni Utwór i pozycję. Gdy ostatni Utwór zniknął — degradacja: zaznaczenie listy, potem brak zaznaczenia.
_Avoid_: resume, restore

**Negocjacja metody (Method negotiation)**:
Jednorazowe rozpoznanie przy starcie aplikacji, którą metodą z ciałem klient mówi do Proxy odczytu: `QUERY` (bezpieczna, idempotentna) czy `POST` (fallback). Sonda `QUERY /health`, wynik w pamięci sesji, a każde żądanie potrafi zejść na `POST`, gdy `QUERY` zostanie odrzucone.
_Avoid_: feature detection, wykrywanie przeglądarki

**Wylogowanie (Sign out)**:
Jawna akcja użytkownika: unieważnienie tokena OAuth po stronie pCloud (`deletetoken`, best-effort) i usunięcie lokalnej kopii tokena oraz rekordu źródła (wraz z wyborem folderu, bo należy do konta). Ostatnio użyty folder główny zostaje zapamiętany na urządzeniu (localStorage) i po kolejnym zalogowaniu jest używany bez pytania, o ile nadal istnieje. Różne od „Wyczyść wszystkie dane”, które usuwa całą bazę i localStorage.
_Avoid_: logout, reset konta

**LWW (Last-Write-Wins)**:
Polityka konfliktów, także między kartami: wygrywa ostatni zapis, bez ostrzeżeń. Historię w pCloud niesie rewizja pliku; w IndexedDB kopii nie ma.
_Avoid_: merge, rozwiązywanie konfliktów

**Rocznik (Year folder)**:
Podfolder Źródła nazywany od roku nagrania (2017–2026); główny filtr listy — drzewko po lewej: klik = filtr, „wszystkie" = reset, aktywny podświetlony pełnym tłem. Wszystkie Roczniki widoczne zawsze (nawet przy pustych wynikach — lista ma nie zaskakiwać). Obok Rocznika listę zawęża jeszcze Szukajka (§5e) — oba filtry składają się.
_Avoid_: katalog, folder (w UI), tagowanie dat

**Szukajka (Search)**:
Filtr listy po nazwie pliku: substring bez rolowania wielkością liter, debounce ~200 ms. Działa na bieżącej liście (Rocznik + sort), współpracuje z jazdą po nieocenionych.
_Avoid_: wyszukiwarka, query, FTS

**Proxy odczytu (Read Proxy)**:
Jedyny komponent pośredniczący — Cloudflare Worker — przez który przeglądarka uzyskuje bajty Utworów z pCloud: passthrough linku do plików plus strumień bajtów z AACO. Odczyty przez `fetch` idą przez Proxy odczytu; odtwarzanie przez element mediowy może iść bezpośrednio.
_Avoid_: backend, serwer aplikacji, CDN

**Ostatnio słuchane (Last Played)**:
Tryb sortowania: malejąco po dacie-czasu ostatniego odtwarzania Utworu (reszta wg nazwy). Zasilane polem `lastPlayed` w Cache ocen, ustawianym w chwili startu odtwarzania.
_Avoid_: historia odtwarzania, kolejka
