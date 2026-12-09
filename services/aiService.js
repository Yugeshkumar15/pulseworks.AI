const env = require('../config/env');
const {
  buildTaskDocumentChunks,
  retrieveRelevantChunks,
  loadImageAttachmentsAsBase64,
} = require('./documentService');

/**
 * Calls the Gemini REST API when GEMINI_API_KEY is configured.
 */
async function callGemini({ promptText, imageParts = [], expectJson = false }) {
  if (!env.GEMINI_API_KEY) return null;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    env.GEMINI_MODEL
  )}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;

  const parts = [{ text: promptText }];
  for (const img of imageParts) {
    parts.push({
      inlineData: {
        mimeType: img.mimeType,
        data: img.data,
      },
    });
  }

  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0.25,
      maxOutputTokens: 1024,
      ...(expectJson ? { responseMimeType: 'application/json' } : {}),
    },
  };

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errBody = await response.text();
    throw new Error(`Gemini API returned ${response.status}: ${errBody.slice(0, 200)}`);
  }

  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  return text || null;
}

/**
 * Deterministic, structured local summary generator when no external API key is configured.
 */
function buildLocalTaskSummary(task, activities = []) {
  const now = new Date();
  const isOverdue = Boolean(
    task.dueDate && task.status !== 'done' && new Date(task.dueDate) < now
  );
  const dueDaysLeft = task.dueDate
    ? Math.ceil((new Date(task.dueDate) - now) / (1000 * 60 * 60 * 24))
    : null;

  let riskLevel = 'low';
  if (isOverdue || task.priority === 'urgent') {
    riskLevel = 'high';
  } else if (task.priority === 'high' || (dueDaysLeft !== null && dueDaysLeft <= 2)) {
    riskLevel = 'medium';
  }

  const assigneeText = task.assignedTo?.name
    ? `assigned to ${task.assignedTo.name}`
    : 'currently unassigned';
  const attachmentCount = Array.isArray(task.attachments) ? task.attachments.length : 0;

  const statusLabels = {
    todo: 'To Do',
    in_progress: 'In Progress',
    in_review: 'In Review',
    done: 'Done',
  };

  const dueSummary = task.dueDate
    ? isOverdue
      ? `Target due date (${new Date(task.dueDate).toLocaleDateString()}) is overdue.`
      : `Due in ${dueDaysLeft} day(s) (${new Date(task.dueDate).toLocaleDateString()}).`
    : 'No due date is currently set.';

  const descriptionExcerpt = (task.description || '').trim();
  const docExcerpt = (task.documentContext || '').trim();

  const summary = [
    `"${task.title}" is a ${task.priority}-priority ${task.category || 'General'} task in "${
      statusLabels[task.status] || task.status
    }" status, ${assigneeText}.`,
    descriptionExcerpt
      ? descriptionExcerpt.split(/(?<=[.!?])\s+/).slice(0, 2).join(' ')
      : 'No detailed task description has been provided yet.',
    `${dueSummary} ${
      attachmentCount > 0
        ? `Includes ${attachmentCount} image attachment(s) and ${activities.length} tracked activity event(s).`
        : `Has ${activities.length} tracked activity event(s).`
    }`,
  ].join(' ');

  const highlights = [];
  if (descriptionExcerpt) {
    const sentences = descriptionExcerpt
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 15);
    highlights.push(...sentences.slice(0, 2));
  }
  if (docExcerpt) {
    const docSentences = docExcerpt
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 15);
    if (docSentences[0]) {
      highlights.push(`Reference Doc: ${docSentences[0]}`);
    }
  }
  if (attachmentCount > 0) {
    highlights.push(
      `Attachments (${attachmentCount}): ${task.attachments
        .map((a) => `${a.originalName} (${a.formattedSize})`)
        .join(', ')}`
    );
  }
  if (highlights.length === 0) {
    highlights.push(`Categorized under "${task.category || 'General'}" with priority "${task.priority}".`);
  }

  const nextSteps = [];
  if (!task.assignedTo) {
    nextSteps.push('Assign an owner to clarify accountability and delivery timeline.');
  }
  if (task.status === 'todo') {
    nextSteps.push('Review requirements and move status to "In Progress" once execution begins.');
  } else if (task.status === 'in_progress') {
    nextSteps.push('Attach progress screenshots or reference notes and prepare for peer review.');
  } else if (task.status === 'in_review') {
    nextSteps.push('Complete final stakeholder sign-off and transition the task to "Done".');
  } else {
    nextSteps.push('Task is marked Done — archive insights or verify follow-up items.');
  }
  if (isOverdue) {
    nextSteps.push('Address overdue schedule immediately by updating scope or revising the due date.');
  }
  if (!docExcerpt) {
    nextSteps.push('Add reference document notes to unlock deeper document-based Q&A.');
  }

  return {
    summary,
    highlights: highlights.slice(0, 4),
    nextSteps: nextSteps.slice(0, 4),
    riskLevel,
    provider: 'pulseworks-local',
    generatedAt: new Date(),
  };
}

/**
 * Generates an executive summary for a task using Gemini API (if configured) or local analyzer.
 */
async function generateTaskSummary(task, activities = []) {
  if (env.GEMINI_API_KEY) {
    try {
      const chunks = buildTaskDocumentChunks({ task, activities });
      const context = chunks.map((c) => `[${c.source}]\n${c.text}`).join('\n\n');
      const imageParts = loadImageAttachmentsAsBase64(task.attachments || []);

      const promptText = `You are PulseWorks AI, an enterprise workspace assistant.
Analyze the following task record, reference document context, activity timeline, and any attached images.
Return a strict JSON object with keys:
- "summary": concise 2-3 sentence executive overview
- "highlights": array of 2-4 crisp bullet strings
- "nextSteps": array of 2-4 actionable next steps
- "riskLevel": one of "low", "medium", or "high"

Task Context:
${context}`;

      const raw = await callGemini({ promptText, imageParts, expectJson: true });
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          summary: String(parsed.summary || '').trim(),
          highlights: Array.isArray(parsed.highlights) ? parsed.highlights.slice(0, 5).map(String) : [],
          nextSteps: Array.isArray(parsed.nextSteps) ? parsed.nextSteps.slice(0, 5).map(String) : [],
          riskLevel: ['low', 'medium', 'high'].includes(parsed.riskLevel) ? parsed.riskLevel : 'low',
          provider: `gemini (${env.GEMINI_MODEL})`,
          generatedAt: new Date(),
        };
      }
    } catch (err) {
      console.warn('[AIService] Gemini summary failed, falling back to local analyzer:', err.message);
    }
  }

  return buildLocalTaskSummary(task, activities);
}

/**
 * Answers a question grounded in task context, attachments, and optional custom document text.
 */
async function answerDocumentQuestion({ task = null, question, customDocumentText = '', activities = [] }) {
  const chunks = buildTaskDocumentChunks({ task, activities, customDocumentText });
  const relevant = retrieveRelevantChunks(chunks, question, 6);

  if (chunks.length === 0) {
    return {
      answer:
        'No task details or document text were found to answer this question. Please add a task description, reference document text, or paste document content.',
      confidence: 'low',
      provider: 'pulseworks-local',
      sources: [],
    };
  }

  if (env.GEMINI_API_KEY) {
    try {
      const contextText = relevant
        .map((c, idx) => `[Source ${idx + 1}: ${c.source}]\n${c.text}`)
        .join('\n\n');
      const imageParts = task ? loadImageAttachmentsAsBase64(task.attachments || []) : [];

      const promptText = `You are PulseWorks AI Document Q&A Assistant.
Answer the user's question ONLY using the provided sources and attached images.
If the answer is not present in the sources, state clearly what is missing without inventing facts.
Cite relevant source labels inline (e.g., [Task Reference Document]).

Sources:
${contextText}

Question: ${question}`;

      const answer = await callGemini({ promptText, imageParts, expectJson: false });
      if (answer) {
        return {
          answer: answer.trim(),
          confidence: relevant[0]?.score >= 2 ? 'high' : 'medium',
          provider: `gemini (${env.GEMINI_MODEL})`,
          sources: relevant.slice(0, 4).map((r) => ({
            source: r.source,
            excerpt: r.text.slice(0, 220),
            score: r.score,
          })),
        };
      }
    } catch (err) {
      console.warn('[AIService] Gemini Q&A failed, falling back to local retrieval:', err.message);
    }
  }

  // Grounded local extractive synthesis
  const topMatches = relevant.filter((r) => r.score > 0);
  if (topMatches.length === 0) {
    const availableSources = [...new Set(chunks.map((c) => c.source))].join(', ');
    return {
      answer: `I could not find a direct match for "${question}" in the available context (${availableSources}). Based on the closest available record (${chunks[0].source}): ${chunks[0].text}`,
      confidence: 'low',
      provider: 'pulseworks-local',
      sources: chunks.slice(0, 2).map((r) => ({
        source: r.source,
        excerpt: r.text.slice(0, 220),
        score: 0,
      })),
    };
  }

  const topScore = topMatches[0].score;
  const confidence = topScore >= 3 ? 'high' : topScore >= 1.5 ? 'medium' : 'low';
  const synthesized = topMatches
    .slice(0, 3)
    .map((match) => `• [${match.source}] ${match.text}`)
    .join('\n');

  return {
    answer: `Based on the indexed task and document context:\n\n${synthesized}`,
    confidence,
    provider: 'pulseworks-local',
    sources: topMatches.slice(0, 4).map((r) => ({
      source: r.source,
      excerpt: r.text.slice(0, 220),
      score: r.score,
    })),
  };
}

module.exports = {
  generateTaskSummary,
  answerDocumentQuestion,
};
