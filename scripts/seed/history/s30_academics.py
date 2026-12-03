"""Academics for three sessions: who taught what, the daily register, exams and
marks, report cards, homework, and the current session's online teaching record.

Sub-steps, in order (each reads what the one before it wrote):

  s30_teaching      past sessions' teaching assignments, closed at the session end
  s30_attendance    every school day of every enrollment
  s30_exams         grading scheme; UT1, Half-Yearly, UT2, Pre-Board, Annual with marks
  s30_reportcards   release, remarks and co-scholastic grades for completed terms
  s30_homework      tasks and submissions, counters from the rows
  s30_lms           syllabus and progress, notes and lesson plans, quizzes, lecture
                    topics, diary, ratings, Saturday revision classes

Everything is keyed so a re-run updates in place, and a database that already
holds the older demo seed's current-session exams and homework is upgraded rather
than duplicated (exams on class + session + name, papers on exam + subject,
homework on section + subject + title).
"""
from __future__ import annotations

import s30_attendance
import s30_exams
import s30_homework
import s30_lms
import s30_reportcards
import s30_teaching
from ctx import Ctx
from s30_model import load


def run(ctx: Ctx) -> None:
    m = load(ctx)
    s30_teaching.run(m)
    s30_attendance.run(m)
    exams = s30_exams.run(m)
    s30_reportcards.run(m, exams)
    s30_homework.run(m)
    s30_lms.run(m)
