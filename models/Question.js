const mongoose = require('mongoose');
const { buildQuestionFields } = require('./questionFields');

const questionSchema = new mongoose.Schema(
    {
        ...buildQuestionFields({ uniqueHash: true }),
        status: {
            type: String,
            enum: ['published', 'pending_script', 'rejected_auto', 'pending_admin', 'rejected_admin'],
            default: 'published',
        },
    },
    { timestamps: true }
);

questionSchema.index({ language: 1, tier: 1, difficulty: 1, status: 1, type: 1 });
questionSchema.index({ status: 1, type: 1 });
questionSchema.index({ status: 1, language: 1 });
questionSchema.index({ language: 1, tier: 1, status: 1, createdAt: -1 });
questionSchema.index(
    { question: 'text', topic: 'text', explanation: 'text' },
    { default_language: 'english', language_override: 'textSearchLanguage' }
);

module.exports = mongoose.model('Question', questionSchema);
