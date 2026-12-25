import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1] / "app"))

import gedcom  # noqa: E402
import relations  # noqa: E402
import stats  # noqa: E402

IDS = {}


def make():
    """Rodzina do testów: ja(1) i wszyscy krewni z wymagań."""
    p = {}

    def add(key, sex, father=None, mother=None):
        pid = len(p) + 1
        IDS[key] = pid
        p[pid] = {"id": pid, "sex": sex, "given": key, "surname": "T",
                  "father_id": IDS.get(father), "mother_id": IDS.get(mother)}

    add("x7", "M"); add("x6", "M", "x7"); add("x5", "M", "x6"); add("x4", "M", "x5")
    add("x3", "M", "x4")
    add("ff", "M", "x3"); add("fm", "F"); add("mf", "M"); add("mm", "F")
    add("fa", "M", "ff", "fm"); add("mo", "F", "mf", "mm")
    add("me", "M", "fa", "mo")
    add("bro", "M", "fa", "mo"); add("sis", "F", "fa", "mo")
    add("stryj", "M", "ff", "fm"); add("ciotkaF", "F", "ff", "fm")
    add("wuj", "M", "mf", "mm"); add("ciotkaM", "F", "mf", "mm")
    add("cStr", "M", "stryj"); add("cStrF", "F", "stryj")
    add("cCio", "M", "wuj"); add("cCioF", "F", "ciotkaM")
    add("son", "M", "me"); add("grand", "F", "son")
    add("bratanek", "M", "bro"); add("siostrzenica", "F", None, "sis")
    add("ggUncle", "M", "x4")  # brat x3 = brat pradziadka
    add("ggSib", "M", "x3")  # brat dziadka ff
    add("c2a", "M", "ggSib"); add("c2", "F", "c2a")  # kuzynka 2. stopnia
    add("c5a", "M", "x6"); add("c5b", "M", "c5a"); add("c5c", "M", "c5b")
    add("c5d", "M", "c5c"); add("c5e", "M", "c5d"); add("c5", "M", "c5e")
    add("wife", "F"); add("wifeFa", "M"); p[IDS["wife"]]["father_id"] = IDS["wifeFa"]
    add("stryjenka", "F"); add("wujenka", "F"); add("macocha", "F")
    return p


class Relations(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.p = make()
        m = [(IDS["fa"], IDS["mo"]), (IDS["ff"], IDS["fm"]), (IDS["mf"], IDS["mm"]),
             (IDS["me"], IDS["wife"]), (IDS["stryj"], IDS["stryjenka"]),
             (IDS["wuj"], IDS["wujenka"]), (IDS["fa"], IDS["macocha"])]
        cls.r = relations.compute(cls.p, m, IDS["me"])

    def check(self, key, label):
        self.assertIn(label, self.r[IDS[key]]["labels"], key)

    def test_ancestors(self):
        for key, label in (("fa", "ojciec"), ("mo", "matka"), ("ff", "dziadek"), ("fm", "babcia"),
                           ("x3", "pradziadek"), ("x4", "prapradziadek"),
                           ("x5", "3×pradziadek (przodek 5. stopnia)"),
                           ("x6", "4×pradziadek (przodek 6. stopnia)")):
            self.check(key, label)

    def test_close(self):
        for key, label in (("bro", "brat"), ("sis", "siostra"), ("son", "syn"), ("grand", "wnuczka"),
                           ("stryj", "stryj"), ("ciotkaF", "ciotka"), ("wuj", "wujek"), ("ciotkaM", "ciotka"),
                           ("bratanek", "bratanek"), ("siostrzenica", "siostrzenica")):
            self.check(key, label)

    def test_cousins(self):
        self.check("cStr", "brat stryjeczny")
        self.check("cStrF", "siostra stryjeczna")
        self.check("cCio", "brat cioteczny")
        self.check("cCioF", "siostra cioteczna")
        self.check("c2", "kuzynka 2. stopnia")
        self.check("c5", "kuzyn 5. stopnia")

    def test_in_laws(self):
        self.check("wife", "żona")
        self.check("wifeFa", "teść")
        self.check("stryjenka", "stryjenka")
        self.check("wujenka", "wujenka")
        self.check("macocha", "macocha")

    def test_lines_and_tones(self):
        r = self.r
        self.assertEqual(r[IDS["ff"]]["lines"], ["FF"])
        self.assertEqual(r[IDS["mm"]]["lines"], ["MM"])
        self.assertEqual(r[IDS["fa"]]["lines"], ["FF", "FM"])
        self.assertEqual(r[IDS["x5"]]["lines"], ["FF"])
        self.assertEqual(r[IDS["stryj"]]["tone"], "white")
        self.assertEqual(r[IDS["ggSib"]]["tone"], "white")
        self.assertEqual(r[IDS["cStr"]]["tone"], "white")
        self.assertEqual(r[IDS["bro"]]["tone"], "neutral")
        self.assertEqual(r[IDS["son"]]["tone"], "neutral")
        self.assertEqual(r[IDS["wife"]]["tone"], "neutral")
        self.assertEqual(r[IDS["me"]]["tone"], "root")


class Collapse(unittest.TestCase):
    def test_same_ancestor_on_both_sides(self):
        p = {}
        def add(pid, sex, father=None):
            p[pid] = {"id": pid, "sex": sex, "given": str(pid), "father_id": father, "mother_id": None}
        add(1, "M"); add(2, "M", 1); add(3, "F")
        p[3]["father_id"] = 1
        add(4, "M", 2); p[4]["mother_id"] = 3
        r = relations.compute(p, [], 4)
        self.assertEqual(sorted(r[1]["lines"]), ["FF", "MF"])


class Stats(unittest.TestCase):
    def setUp(self):
        self.p = {
            1: {"id": 1, "given": "Jan", "surname": "A", "sex": "M", "birth_year": 1900, "birth_month": 5, "birth_day": 10,
                "death_year": 1980, "death_month": 5, "death_day": 3},
            2: {"id": 2, "given": "Ewa", "surname": "B", "sex": "F", "birth_year": 1905, "death_year": 1995,
                "death_month": 5, "death_day": 3},
            3: {"id": 3, "given": "Ola", "surname": "C", "sex": "F", "birth_year": 1910, "death_year": 1980},
        }
        self.m = [{"a_id": 1, "b_id": 2, "year": 1930, "month": 5, "day": 3}]

    def test_stats(self):
        s = stats.statistics(self.p, self.m)
        self.assertEqual(s["men"]["value"], 79)  # bez 7 dni do 80
        self.assertEqual(s["women"]["value"], 80)
        self.assertEqual(s["oldest"][0]["age"], 90)
        self.assertEqual(s["marriages"][0]["years"], 50)

    def test_calendar(self):
        c = stats.calendar_month(self.p, self.m, 2010, 5)
        texts = [e["text"] for e in c["events"]]
        self.assertIn("30. rocznica śmierci: Jan A", texts)
        self.assertIn("110. rocznica urodzin: Jan A", texts)
        self.assertIn("80. rocznica ślubu: Jan A i Ewa B", texts)
        self.assertEqual(c["skipped"], 3)  # same lata lub brak dnia: Ewa i Ola

    def test_duplicates(self):
        a = {"id": 1, "given": "Łukasz", "surname": "Żak", "birth_year": 1900}
        b = {"id": 2, "given": "lukasz", "surname": "zak", "birth_year": 1900}
        c = {"id": 3, "given": "Anna", "maiden": "Nowak", "married": "Kos", "birth_year": 1900}
        d = {"id": 4, "given": "ANNA", "surname": "Nowak", "birth_year": 1900}
        pairs = stats.duplicate_pairs({x["id"]: x for x in (a, b, c, d)})
        self.assertEqual(sorted(pairs), [(1, 2), (3, 4)])
        self.assertEqual(stats.duplicate_pairs({1: a, 2: b}, {(1, 2)}), [])


SAMPLE = """0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Jan /Kowalski/
1 SEX M
1 BIRT
2 DATE 12 MAR 1902
2 PLAC Kraków
1 DEAT
2 DATE ABT 1975
0 @I2@ INDI
1 NAME Anna /Nowak/
2 _MARNM Kowalska
1 SEX F
1 NOTE Pierwszy wiersz
2 CONT drugi
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 CHIL @I3@
1 MARR
2 DATE BET 1925 AND 1926
2 PLAC Tarnów
0 @I3@ INDI
1 NAME Piotr /Kowalski/
1 SEX M
0 TRLR
"""


class Gedcom(unittest.TestCase):
    def test_parse(self):
        people, fams = gedcom.parse(SAMPLE.encode())
        jan, anna = people["@I1@"], people["@I2@"]
        self.assertEqual((jan["birth_day"], jan["birth_month"], jan["birth_year"]), (12, 3, 1902))
        self.assertEqual((jan["death_year"], jan["death_about"]), (1975, 1))
        self.assertEqual((anna["maiden"], anna["married"]), ("Nowak", "Kowalska"))
        self.assertEqual(anna["notes"], "Pierwszy wiersz\ndrugi")
        self.assertEqual(fams[0]["date"]["year"], 1925)
        self.assertEqual(fams[0]["place"], "Tarnów")

    def test_encodings(self):
        ansel = b"0 HEAD\n1 CHAR ANSEL\n0 @I1@ INDI\n1 NAME \xa1ukasz /\xe2Sw\xf1a/\n"
        self.assertEqual(gedcom.parse(ansel)[0]["@I1@"]["given"], "Łukasz")
        self.assertEqual(gedcom.parse(ansel)[0]["@I1@"]["surname"], "Śwą")
        cp = "0 @I1@ INDI\n1 NAME Żaneta /Łąka/\n".encode("cp1250")
        self.assertEqual(gedcom.parse(cp)[0]["@I1@"]["surname"], "Łąka")


if __name__ == "__main__":
    unittest.main()
