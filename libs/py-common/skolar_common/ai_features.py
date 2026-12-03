"""AI feature groups — what a plan can include, and which group a call belongs to.

Shared by the control plane (which enforces plans at the AI gateway) and each
school server's AI service (which enforces the policy pushed to it), so the two
can never disagree about whether "teacher.quiz" is the quiz builder.
"""

from __future__ import annotations

FEATURE_GROUPS: dict[str, str] = {
    "assistant": "Portal assistant (every portal's chat)",
    "tutor": "Student AI tutor",
    "quiz": "AI quiz builder",
    "assignment": "AI assignment writer",
    "grading": "AI assignment check",
    "notes": "Reading teachers' notes (photos transcribed)",
    "board": "Smart board (notes from the board, explain a region)",
    "reports": "AI report writing",
    "voice": "AI voice (lessons read aloud, Sarvam)",
    "images": "AI pictures (generated images in lessons)",
}


def group_of(feature: str) -> str:
    """The group an AI call's feature name belongs to; "other" if none."""
    f = (feature or "").lower()
    # Voice and pictures come first: "voice.tutor" is the tutor speaking, but it
    # is metered, routed and sold on its own, not as part of the tutor.
    if f.startswith("voice"):
        return "voice"
    if f.startswith("images"):
        return "images"
    if f.startswith("assistant"):
        return "assistant"
    if f.startswith("tutor"):
        return "tutor"
    if f == "teacher.quiz":
        return "quiz"
    if f == "teacher.assignment":
        return "assignment"
    if f.startswith("grading"):
        return "grading"
    if f.startswith("notes"):
        return "notes"
    if f.startswith("board"):
        return "board"
    if f.startswith("report"):
        return "reports"
    return "other"


__all__ = ["FEATURE_GROUPS", "group_of"]
