# Drzewo rodzinne

Lokalna aplikacja do drzewa genealogicznego. Działa w Dockerze na Twoim komputerze i jest dostępna tylko z niego.

## Uruchomienie

1. Zainstaluj Docker (Docker Desktop lub Docker Engine z Compose).
2. Skopiuj ten folder na komputer.
3. W folderze uruchom:

```bash
docker compose up -d
```

4. Otwórz `http://localhost:8080`.

Aplikacja uruchamia się sama po starcie Dockera. Aby ją zatrzymać:

```bash
docker compose down
```

## Dane

Wszystko jest w folderze `dane/`. Przeniesienie drzewa na inny komputer to skopiowanie całego folderu projektu razem z `dane/`.

„Zapisz kopię” tworzy plik ZIP z drzewem, zdjęciami i aktami. Klucz API nie trafia do kopii.

## Tłumaczenie akt

Wymaga internetu i płatnego klucza Claude API z console.anthropic.com. Klucz wklejasz w Ustawieniach. Do Anthropic wysyłany jest tylko tłumaczony skan.

## Testy

```bash
python3 -m unittest tests/test_logic.py
```
