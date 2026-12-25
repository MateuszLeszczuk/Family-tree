"""Polskie nazwy pokrewieństwa i linie dziadków względem osoby głównej."""


def _sex(sex, m, f, n):
    return {"M": m, "F": f}.get(sex, n)


def _ancestors(pid, people, memo):
    """{przodek: zbiór odległości}, razem z samą osobą (odległość 0)."""
    if pid in memo:
        return memo[pid]
    memo[pid] = {pid: {0}}  # chroni przed cyklem w uszkodzonych danych
    result = {pid: {0}}
    person = people[pid]
    for parent in (person.get("father_id"), person.get("mother_id")):
        if parent in people:
            for anc, dists in _ancestors(parent, people, memo).items():
                result.setdefault(anc, set()).update(d + 1 for d in dists)
    memo[pid] = result
    return result


def ancestor_word(a, sex):
    if a == 1:
        return _sex(sex, "ojciec", "matka", "rodzic")
    if a == 2:
        return _sex(sex, "dziadek", "babcia", "dziadek lub babcia")
    if a == 3:
        return _sex(sex, "pradziadek", "prababcia", "pradziadek lub prababcia")
    if a == 4:
        return _sex(sex, "prapradziadek", "praprababcia", "prapradziadek lub praprababcia")
    n = a - 2
    return _sex(sex, f"{n}×pradziadek", f"{n}×prababcia", f"{n}×pradziadek lub {n}×prababcia")


def _ancestor_genitive(a, sex):
    if a == 2:
        return _sex(sex, "dziadka", "babci", "dziadka lub babci")
    if a == 3:
        return _sex(sex, "pradziadka", "prababci", "pradziadka lub prababci")
    if a == 4:
        return _sex(sex, "prapradziadka", "praprababci", "prapradziadka lub praprababci")
    n = a - 2
    return _sex(sex, f"{n}×pradziadka", f"{n}×prababci", f"{n}×pradziadka lub {n}×prababci")


def descendant_word(b, sex):
    if b == 1:
        return _sex(sex, "syn", "córka", "dziecko")
    if b == 2:
        return _sex(sex, "wnuk", "wnuczka", "wnuk lub wnuczka")
    if b == 3:
        return _sex(sex, "prawnuk", "prawnuczka", "prawnuk lub prawnuczka")
    if b == 4:
        return _sex(sex, "praprawnuk", "praprawnuczka", "praprawnuk lub praprawnuczka")
    n = b - 2
    return _sex(sex, f"{n}×prawnuk", f"{n}×prawnuczka", f"{n}×prawnuk lub {n}×prawnuczka")


class _Kin:
    def __init__(self, people, marriages, root):
        self.people = people
        self.root = root
        self.memo = {}
        self.spouses = {}
        for a, b in marriages:
            self.spouses.setdefault(a, set()).add(b)
            self.spouses.setdefault(b, set()).add(a)
        me = people[root]
        self.father = me.get("father_id") if me.get("father_id") in people else None
        self.mother = me.get("mother_id") if me.get("mother_id") in people else None
        self.root_anc = self.anc(root)
        self.father_anc = self.anc(self.father) if self.father else {}
        self.mother_anc = self.anc(self.mother) if self.mother else {}

    def anc(self, pid):
        return _ancestors(pid, self.people, self.memo)

    def sex(self, pid):
        return self.people[pid].get("sex", "")

    def common(self, pid):
        mine = self.anc(pid)
        common = [c for c in mine if c in self.root_anc]
        return [
            c for c in common
            if not any(d != c and c in self.anc(d) for d in common)
        ]

    def blood(self, pid):
        common = self.common(pid)
        mine = self.anc(pid)
        pairs = [(c, a, b) for c in common for a in self.root_anc[c] for b in mine[c]]
        labels = []
        for c, a, b in pairs:
            label = self.name(pid, c, a, b, pairs)
            if label not in labels:
                labels.append(label)
        return labels

    def name(self, pid, top, a, b, pairs):
        sex = self.sex(pid)
        if b == 0:
            word = ancestor_word(a, sex)
            return f"{word} (przodek {a}. stopnia)" if a >= 5 else word
        if a == 0:
            return descendant_word(b, sex)
        by_father = a >= 2 and (a - 1) in self.father_anc.get(top, ())
        by_mother = a >= 2 and (a - 1) in self.mother_anc.get(top, ())
        if a == 1 and b == 1:
            word = _sex(sex, "brat", "siostra", "rodzeństwo")
            shared = sum(1 for _, x, y in pairs if x == 1 and y == 1)
            me, other = self.people[self.root], self.people[pid]
            known = all(p.get("father_id") and p.get("mother_id") for p in (me, other))
            if shared == 1 and known:
                return _sex(sex, "brat przyrodni", "siostra przyrodnia", "rodzeństwo przyrodnie")
            return word
        if a == 2 and b == 1:
            if sex == "F":
                return "ciotka"
            if sex == "M":
                return "stryj" if by_father else "wujek"
            return "ciotka lub wujek"
        if a == 1 and b == 2:
            sibling = self.sibling_on_path(pid, top, b)
            sibling_sex = self.sex(sibling) if sibling else ""
            if sibling_sex == "M":
                return _sex(sex, "bratanek", "bratanica", "dziecko brata")
            if sibling_sex == "F":
                return _sex(sex, "siostrzeniec", "siostrzenica", "dziecko siostry")
            return "dziecko rodzeństwa"
        if a == 1:
            sibling = self.sibling_on_path(pid, top, b)
            sibling_sex = self.sex(sibling) if sibling else ""
            who = _sex(sibling_sex, "brata", "siostry", "rodzeństwa")
            return f"{descendant_word(b - 1, sex)} {who}"
        if b == 1:
            person = next((x for x in self.root_line(top, a) if self.sex(x)), None)
            return (
                f"{_sex(sex, 'brat', 'siostra', 'rodzeństwo')} "
                f"{_ancestor_genitive(a - 1, self.sex(person) if person else '')}"
            )
        if a == 2 and b == 2:
            if by_mother and not by_father:
                return _sex(sex, "brat cioteczny", "siostra cioteczna", "rodzeństwo cioteczne")
            return _sex(sex, "brat stryjeczny", "siostra stryjeczna", "rodzeństwo stryjeczne")
        if a == b:
            return f"{_sex(sex, 'kuzyn', 'kuzynka', 'kuzyn lub kuzynka')} {a - 1}. stopnia"
        return f"krewny (wspólny przodek: {self.display(top)}, {a} pokoleń ode mnie, {b} od tej osoby)"

    def sibling_on_path(self, pid, top, b):
        for x, dists in self.anc(pid).items():
            if (b - 1) in dists and 1 in self.anc(x).get(top, ()):
                return x
        return None

    def root_line(self, top, a):
        return [
            x for x, dists in self.root_anc.items()
            if (a - 1) in dists and 1 in self.anc(x).get(top, ())
        ]

    def display(self, pid):
        p = self.people[pid]
        return " ".join(s for s in (p.get("given"), p.get("married") or p.get("surname")) if s) or "nieznany"

    def affinal(self, pid, blood_of):
        sex = self.sex(pid)
        spouses = self.spouses.get(pid, set())
        root_spouses = self.spouses.get(self.root, set())
        me = self.people[self.root]
        person = self.people[pid]
        labels = []
        if self.root in spouses:
            labels.append(_sex(sex, "mąż", "żona", "małżonek"))
        for s in spouses:
            if s in (self.father, self.mother) and pid not in (self.father, self.mother):
                labels.append(_sex(sex, "ojczym", "macocha", "partner rodzica"))
            for word in blood_of.get(s, []):
                if word in ("syn", "córka", "dziecko"):
                    labels.append(_sex(sex, "zięć", "synowa", "partner dziecka"))
                elif word in ("brat", "brat przyrodni"):
                    labels.append(_sex(sex, "szwagier", "bratowa", "partner brata"))
                elif word in ("siostra", "siostra przyrodnia"):
                    labels.append(_sex(sex, "szwagier", "szwagierka", "partner siostry"))
                elif word == "wujek":
                    labels.append(_sex(sex, "mąż ciotki", "wujenka", "partner wujka"))
                elif word == "stryj":
                    labels.append(_sex(sex, "mąż ciotki", "stryjenka", "partner stryja"))
                elif word == "ciotka":
                    labels.append(_sex(sex, "mąż ciotki", "żona wujka", "partner ciotki"))
        for s in root_spouses:
            other = self.people.get(s)
            if not other:
                continue
            if pid in (other.get("father_id"), other.get("mother_id")):
                labels.append(_sex(sex, "teść", "teściowa", "rodzic małżonka"))
            parents = {other.get("father_id"), other.get("mother_id")} - {None}
            if parents & {person.get("father_id"), person.get("mother_id")} and pid != s:
                labels.append(_sex(sex, "szwagier", "szwagierka", "rodzeństwo małżonka"))
        if not labels and pid not in blood_of and any(s in blood_of for s in spouses):
            labels.append(_sex(sex, "mąż krewnej", "żona krewnego", "partner krewnego"))
        return list(dict.fromkeys(labels))


def compute(people, marriages, root):
    """Dla każdej osoby: nazwy pokrewieństwa, linie (FF/FM/MF/MM) i ton kafelka."""
    if root not in people:
        return {pid: {"labels": [], "lines": [], "tone": "neutral"} for pid in people}
    kin = _Kin(people, marriages, root)
    me = people[root]
    fa, mo = people.get(kin.father), people.get(kin.mother)
    grandparents = {
        "FF": fa.get("father_id") if fa else None, "FM": fa.get("mother_id") if fa else None,
        "MF": mo.get("father_id") if mo else None, "MM": mo.get("mother_id") if mo else None,
    }
    grand_anc = {k: kin.anc(v) for k, v in grandparents.items() if v in people}
    blood = {pid: kin.blood(pid) for pid in people if pid != root and kin.common(pid)}
    my_parents = {kin.father, kin.mother} - {None}
    result = {}
    for pid, person in people.items():
        lines = [code for code, anc in grand_anc.items() if pid in anc]
        if pid == kin.father:
            lines = ["FF", "FM"]
        elif pid == kin.mother:
            lines = ["MF", "MM"]
        labels = blood.get(pid) or (["osoba główna"] if pid == root else [])
        if pid != root:
            labels = labels + [x for x in kin.affinal(pid, blood) if x not in labels]
        if pid == root:
            tone = "root"
        elif lines:
            tone = "line"
        elif pid not in blood:
            tone = "neutral"
        else:
            own_parents = {person.get("father_id"), person.get("mother_id")} - {None}
            descendant = root in kin.anc(pid)
            tone = "neutral" if descendant or (own_parents & my_parents) else "white"
        result[pid] = {
            "labels": labels or ["brak pokrewieństwa"],
            "lines": lines,
            "tone": tone,
        }
    return result
