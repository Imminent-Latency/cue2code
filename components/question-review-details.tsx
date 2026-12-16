import type { QuestionReview } from "@/lib/question-review";
import { traceRouteHref } from "@/lib/routes";
import CoachText from "./coach-text";
import { AiFeedbackPrompt } from "./feedback";
import { citationUrl } from "./research-sources";

export default function QuestionReviewDetails({
  review,
  attemptId,
}: {
  review: QuestionReview;
  attemptId?: string;
}) {
  return (
    <section
      className="question-review-details"
      aria-label="Question and evidence review"
    >
      <h3>Question and evidence review</h3>
      <p>
        {review.questions.length} questions · Revision {review.revision} ·{" "}
        {review.coverageComplete
          ? "Material evidence covered"
          : "Coverage incomplete"}
      </p>
      <p className="question-review-note">
        These are internal investigation questions, not a checklist for you.
        Findings remain open to correction in the conversation.
      </p>
      {review.limitations.map((s, i) => (
        <CoachText key={i} sources={review.sources}>
          {s}
        </CoachText>
      ))}
      {review.coachNote && (
        <div className="diagnostic-event">
          <strong>Coach selection &amp; insights</strong>
          <CoachText sources={review.sources}>{review.coachNote}</CoachText>
          <small>
            Asked:{" "}
            {review.turnAskedIds?.length
              ? review.turnAskedIds.join(", ")
              : "none"}
            {" · "}
            Insights used:{" "}
            {review.turnSurfacedIds?.length
              ? review.turnSurfacedIds.join(", ")
              : "none"}
          </small>
        </div>
      )}
      <details className="diagnostic-event">
        <summary>Coverage by topic</summary>
        {review.coverage.map((c) => (
          <div key={c.topic}>
            <strong>{c.topic.replaceAll("-", " ")}</strong>
            <CoachText sources={review.sources}>{c.rationale}</CoachText>
            <small>
              {c.questionIds.join(", ") || "No further question needed"}
            </small>
          </div>
        ))}
      </details>
      {review.questions.map(
        ({
          question: q,
          candidate,
          verdict: v,
          updatedRevision,
          askedMessageIds,
          surfacedMessageIds,
          analystTraceId,
          judgeTraceId,
        }) => (
          <details key={q.id} className="diagnostic-event">
            <summary>
              <span>
                <CoachText inline>{q.question}</CoachText>
              </span>
              <small>
                {v.disposition.replaceAll("-", " ")}
                {v.coachingRole
                  ? ` · ${v.coachingRole.replaceAll("-", " ")}`
                  : ""}
              </small>
            </summary>
            <CoachText sources={review.sources}>{q.purpose}</CoachText>
            <small>
              {q.id} · {q.priority} priority · Updated in revision{" "}
              {updatedRevision}
              {askedMessageIds.length || review.turnAskedIds?.includes(q.id)
                ? " · Asked in conversation"
                : ""}
              {surfacedMessageIds?.length ||
              review.turnSurfacedIds?.includes(q.id)
                ? " · Used in coaching"
                : ""}
            </small>
            <h4>Reviewed finding · {v.decision.replaceAll("-", " ")}</h4>
            <p>
              {v.classification.replaceAll("-", " ")}
              {v.missingEvidence && v.missingEvidence !== "none"
                ? ` · missing ${v.missingEvidence} evidence`
                : ""}
            </p>
            <CoachText sources={review.sources}>{v.answer}</CoachText>
            <CoachText sources={review.sources}>{v.justification}</CoachText>
            {v.uncertainty && (
              <p>
                <strong>Uncertainty: </strong>
                <CoachText inline sources={review.sources}>
                  {v.uncertainty}
                </CoachText>
              </p>
            )}
            {v.alternatives.length > 0 && (
              <ul>
                {v.alternatives.map((s, i) => (
                  <li key={i}>
                    <CoachText inline sources={review.sources}>
                      {s}
                    </CoachText>
                  </li>
                ))}
              </ul>
            )}
            {(["supporting", "conflicting"] as const).map((side) => (
              <details key={side}>
                <summary>
                  {side === "supporting"
                    ? "Supporting evidence"
                    : "Conflicting evidence"}
                </summary>
                <p>
                  Recording events:{" "}
                  {v[side].sequences.join(", ") || "None cited"}
                </p>
                {v[side].learner.map((c, i) => (
                  <blockquote key={i}>
                    {c.quote}
                    <small>Message {c.messageId}</small>
                  </blockquote>
                ))}
                <p>
                  Language assistance:{" "}
                  {v[side].assistanceIds.join(", ") || "None cited"}
                </p>
                {v[side].sourceUrls
                  .filter((url) => citationUrl(url))
                  .map((url) => {
                    const source = review.sources?.find((s) => s.url === url);
                    return (
                      <div key={url}>
                        <p>
                          <a href={url} target="_blank" rel="noreferrer">
                            {source?.title ?? url}
                          </a>
                        </p>
                        {source && (
                          <details>
                            <summary>
                              Retrieved excerpt · {source.version}
                            </summary>
                            <pre>{source.excerpt}</pre>
                            <small>
                              {source.kind} · Retrieved{" "}
                              {new Date(source.retrievedAt).toLocaleString()}
                            </small>
                          </details>
                        )}
                      </div>
                    );
                  })}
              </details>
            ))}
            <details>
              <summary>Original analyst answer (before verification)</summary>
              <CoachText sources={review.sources}>{candidate.answer}</CoachText>
              <CoachText sources={review.sources}>
                {candidate.justification}
              </CoachText>
            </details>
            <p>
              {analystTraceId && (
                <a href={traceRouteHref(analystTraceId)}>
                  Analyst trace
                </a>
              )}
              {analystTraceId && judgeTraceId ? " · " : ""}
              {judgeTraceId && (
                <a href={traceRouteHref(judgeTraceId)}>
                  Judge trace
                </a>
              )}
            </p>
            {attemptId && (
              <AiFeedbackPrompt
                variant="inline"
                prompt="Was this question helpful?"
                target={{
                  kind: "question-review-item",
                  attemptId,
                  questionId: q.id,
                }}
              />
            )}
          </details>
        ),
      )}
      {/* Rated after reading the questions it rates, like the takeaways. */}
      {attemptId && (
        <AiFeedbackPrompt
          variant="inline"
          prompt="Was this question review helpful?"
          target={{ kind: "question-review", attemptId }}
        />
      )}
    </section>
  );
}
