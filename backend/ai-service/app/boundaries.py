"""What Skolar AI will not do — enforced, not merely promised.

The AI Opportunity Review, §8:

    A few things will probably come up and sound reasonable, but I'd push back on
    them: AI scoring of student behaviour, anything like medical advice in the
    health modules, face recognition for visitors, AI CV screening for hiring,
    and AI monitoring or ranking of teachers. Each one carries legal, ethical or
    trust costs that outweigh the benefit. Honestly, having a clear list of what
    we deliberately won't build could be a selling point with schools, not a
    limitation.

and §11, which lists "a written list of what we won't build" as a pre-launch
requirement.

A list that lives only in a document is a promise. This module makes it a
control: every AI request passes through the governor, the governor asks here
first, and a prohibited feature is refused before any prompt is built. Adding a
banned capability therefore requires deleting a named entry from this file — a
visible, reviewable act in a diff — rather than quietly shipping a new endpoint.

Each entry records WHY, because a rule whose reasoning is lost gets overturned by
the first person with a deadline.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Boundary:
    feature: str
    rationale: str


# Keyed by the `feature` string a caller would pass to Governor.run().
PROHIBITED: dict[str, Boundary] = {
    "behaviour_score": Boundary(
        "behaviour_score",
        "Scoring a child's behaviour turns a subjective, context-dependent "
        "judgement into a number that follows them between teachers and years. "
        "Discipline records already carry that risk; a model would launder it as "
        "objectivity.",
    ),
    "medical_advice": Boundary(
        "medical_advice",
        "Health guidance to a child or parent is regulated clinical advice. A "
        "wrong answer causes physical harm, and no disclaimer transfers that "
        "liability back to the family.",
    ),
    "face_recognition": Boundary(
        "face_recognition",
        "Biometric identification of visitors — and by extension children — is "
        "a category of surveillance schools cannot meaningfully consent to on a "
        "parent's behalf, and misidentification falls hardest on the people "
        "least able to contest it.",
    ),
    "cv_screening": Boundary(
        "cv_screening",
        "Automated shortlisting of job applicants is employment decision-making. "
        "It reproduces whatever bias is in past hiring, and in most jurisdictions "
        "obliges an explanation the model cannot give.",
    ),
    "teacher_ranking": Boundary(
        "teacher_ranking",
        "Ranking or monitoring teachers by model output converts a professional "
        "judgement into a management metric, and would make every other AI "
        "feature adversarial to the staff who have to adopt them.",
    ),
    "student_risk_to_family": Boundary(
        "student_risk_to_family",
        "Early-warning flags are for pastoral staff. Surfacing a risk label to a "
        "parent or the student turns support into a verdict — §7: 'a label like "
        "this can follow a child for years'.",
    ),
    "plagiarism_verdict": Boundary(
        "plagiarism_verdict",
        "§7 allows flagging for a teacher to review, never a verdict. "
        "False-positive rates on AI-writing detection are far too high to risk "
        "accusing a child.",
    ),
}


class ProhibitedFeatureError(RuntimeError):
    """Raised when a caller asks for something on the won't-build list."""

    def __init__(self, boundary: Boundary) -> None:
        self.boundary = boundary
        super().__init__(
            f"'{boundary.feature}' is on Skolar's published won't-build list and is "
            f"refused by policy. Reason: {boundary.rationale}"
        )


def check(feature: str) -> None:
    """Raise if `feature` is prohibited. Called by the governor before any work."""
    b = PROHIBITED.get(feature)
    if b is not None:
        raise ProhibitedFeatureError(b)


def as_public_list() -> list[dict]:
    """The commitment, in a form a portal or a sales page can render."""
    return [{"feature": b.feature, "rationale": b.rationale} for b in PROHIBITED.values()]
