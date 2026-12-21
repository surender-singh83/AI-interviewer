import type { Metadata } from 'next';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export const metadata: Metadata = { title: 'Your data and AI interviews · AI Interviewer' };

// F12-S11 — the candidate-facing notice: AI disclosure, human review, what is kept and for how
// long, and how to ask for access or deletion. Static text; draft wording pending legal review.
export default function CandidatePrivacyPage() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1 className="text-2xl leading-tight font-semibold">Your data and AI interviews</h1>
        </CardTitle>
        <CardDescription>
          How interviews on AI Interviewer work and what happens to your information.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6 text-sm leading-relaxed">
        <section className="space-y-2">
          <h2 className="font-semibold">An AI conducts the interview, people decide</h2>
          <p>
            Your interview is a text chat with an AI interviewer acting for the company you applied
            to. The AI suggests scores and notes, each linked to what you wrote. People on the
            hiring team read them, can change them, and make every decision. The AI never makes a
            hiring decision on its own.
          </p>
          <p>
            You are never asked about, or assessed on, personal characteristics such as age, gender,
            religion, ethnicity, marital status or disability.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="font-semibold">What is kept</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              The details the company entered: your name, email and, if given, phone and resume.
            </li>
            <li>
              The interview transcript and the AI&apos;s scores, plus any changes made by reviewers.
            </li>
            <li>
              Notes that you left the interview tab or pasted text (that it happened and for how
              long, never the pasted text).
            </li>
            <li>Your consent, with the time it was given.</li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="font-semibold">How long</h2>
          <p>
            Each company sets a retention period. When you have had no activity for that long, your
            data is deleted automatically. A record that the deletion happened is kept, without your
            personal details.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="font-semibold">Your choices</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong>See your data:</strong> ask the company that invited you. They can export
              everything held about you.
            </li>
            <li>
              <strong>Delete your data:</strong> ask the company; deletion covers every job you
              applied for with them.
            </li>
            <li>
              <strong>Prefer a person:</strong> if you would rather not be interviewed by an AI, or
              need an adjustment, contact the company before starting. Reply to your invitation
              email to reach them.
            </li>
          </ul>
        </section>
      </CardContent>
    </Card>
  );
}
