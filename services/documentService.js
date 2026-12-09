const fs = require('fs');
const path = require('path');
const env = require('../config/env');

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'should',
  'could', 'can', 'may', 'might', 'shall', 'to', 'of', 'in', 'for', 'on',
  'with', 'at', 'by', 'from', 'as', 'into', 'about', 'like', 'through',
  'after', 'before', 'between', 'out', 'up', 'down', 'and', 'or', 'but',
  'if', 'then', 'than', 'so', 'that', 'this', 'these', 'those', 'it', 'its',
  'what', 'which', 'who', 'whom', 'when', 'where', 'why', 'how', 'all', 'any',
  'both', 'each', 'few', 'more', 'most', 'other', 'some', 'such', 'no', 'not',
  'only', 'own', 'same', 'too', 'very', 'just',
]);

/**
 * Tokenizes text into normalized search keywords.
 * @param {string} text
 * @returns {string[]}
 */
function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}

/**
 * Splits a document string into clean overlapping chunks / sentences for retrieval.
 * @param {string} text
 * @param {string} sourceLabel
 * @returns {Array<{ source: string, text: string }>}
 */
function chunkText(text, sourceLabel) {
  const cleaned = String(text || '').trim();
  if (!cleaned) return [];

  const paragraphs = cleaned
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks = [];
  for (const para of paragraphs) {
    if (para.length <= 420) {
      chunks.push({ source: sourceLabel, text: para });
      continue;
    }

    const sentences = para.split(/(?<=[.!?])\s+/);
    let current = '';
    for (const sentence of sentences) {
      if ((current + ' ' + sentence).trim().length > 420 && current) {
        chunks.push({ source: sourceLabel, text: current.trim() });
        current = sentence;
      } else {
        current = (current + ' ' + sentence).trim();
      }
    }
    if (current.trim()) {
      chunks.push({ source: sourceLabel, text: current.trim() });
    }
  }

  return chunks;
}

/**
 * Builds normalized document chunks from a task, its attachments, activities, and optional custom text.
 */
function buildTaskDocumentChunks({ task, activities = [], customDocumentText = '' }) {
  const chunks = [];

  if (task) {
    const dueStr = task.dueDate ? new Date(task.dueDate).toISOString().split('T')[0] : 'Not set';
    const assigneeStr = task.assignedTo?.name
      ? `${task.assignedTo.name} (${task.assignedTo.email})`
      : 'Unassigned';
    const creatorStr = task.createdBy?.name
      ? `${task.createdBy.name} (${task.createdBy.email})`
      : 'Unknown';

    chunks.push({
      source: 'Task Metadata',
      text: [
        `Title: ${task.title}`,
        `Status: ${task.status} | Priority: ${task.priority} | Category: ${task.category || 'General'}`,
        `Tags: ${(task.tags || []).length ? task.tags.join(', ') : 'None'}`,
        `Due Date: ${dueStr} | Owner: ${creatorStr} | Assignee: ${assigneeStr}`,
      ].join('. '),
    });

    if (task.description) {
      chunks.push(...chunkText(task.description, 'Task Description'));
    }

    if (task.documentContext) {
      chunks.push(...chunkText(task.documentContext, 'Task Reference Document'));
    }

    if (Array.isArray(task.attachments) && task.attachments.length > 0) {
      const attachmentLines = task.attachments.map((att) => {
        const dims = att.width && att.height ? `${att.width}x${att.height}px` : 'dimensions unknown';
        return `Attachment "${att.originalName}" (${att.mimeType}, ${att.formattedSize}, ${dims}, uploaded ${new Date(
          att.uploadedAt
        ).toISOString().split('T')[0]})`;
      });
      chunks.push({
        source: 'Task Attachments',
        text: attachmentLines.join('; '),
      });
    }

    if (activities.length > 0) {
      const recentLog = activities
        .slice(0, 8)
        .map((act) => `${act.action}: ${act.description} (${new Date(act.createdAt).toISOString().split('T')[0]})`)
        .join(' | ');
      chunks.push({
        source: 'Activity History',
        text: recentLog,
      });
    }
  }

  if (customDocumentText && customDocumentText.trim()) {
    chunks.push(...chunkText(customDocumentText, 'Uploaded / Pasted Document'));
  }

  return chunks;
}

/**
 * Ranks chunks by relevance against a user question.
 * @param {Array<{ source: string, text: string }>} chunks
 * @param {string} question
 * @param {number} topK
 */
function retrieveRelevantChunks(chunks, question, topK = 5) {
  const qTokens = tokenize(question);
  const qLower = String(question || '').toLowerCase().trim();

  if (chunks.length === 0) return [];

  const scored = chunks.map((chunk, index) => {
    const textLower = chunk.text.toLowerCase();
    const cTokens = tokenize(chunk.text);
    const cSet = new Set(cTokens);

    let overlap = 0;
    for (const token of qTokens) {
      if (cSet.has(token)) {
        overlap += 2;
      } else if (cTokens.some((ct) => ct.startsWith(token) || token.startsWith(ct))) {
        overlap += 1;
      }
    }

    const phraseBonus = qLower.length > 4 && textLower.includes(qLower) ? 4 : 0;
    const density = qTokens.length > 0 ? overlap / Math.sqrt(qTokens.length) : 0;
    const score = Number((density + phraseBonus).toFixed(3));

    return {
      ...chunk,
      index,
      score,
    };
  });

  const sorted = scored.sort((a, b) => b.score - a.score);
  const positiveMatches = sorted.filter((item) => item.score > 0);

  if (positiveMatches.length > 0) {
    return positiveMatches.slice(0, topK);
  }

  // Return primary metadata/document context if no lexical overlap was found
  return sorted.slice(0, Math.min(3, sorted.length));
}

/**
 * Reads up to 3 PNG/JPEG image attachments as base64 parts for multimodal LLM inference.
 * @param {Array} attachments
 * @returns {Array<{ mimeType: string, data: string, name: string }>}
 */
function loadImageAttachmentsAsBase64(attachments = []) {
  const parts = [];
  for (const att of attachments.slice(0, 3)) {
    const filePath = path.join(env.UPLOAD_DIR, att.filename);
    if (!fs.existsSync(filePath)) continue;
    const stats = fs.statSync(filePath);
    if (stats.size > 3 * 1024 * 1024) continue;

    const data = fs.readFileSync(filePath).toString('base64');
    parts.push({
      mimeType: att.mimeType,
      data,
      name: att.originalName,
    });
  }
  return parts;
}

module.exports = {
  tokenize,
  chunkText,
  buildTaskDocumentChunks,
  retrieveRelevantChunks,
  loadImageAttachmentsAsBase64,
};
