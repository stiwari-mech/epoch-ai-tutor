// The curriculum. One subject, eight topics, three or four subtopics each.
// Subtopics are the unit the tutor tracks strengths and weaknesses on.

export const SUBJECT = 'Data analytics and machine learning basics';

export const AUDIENCE =
  'First-year postgraduate students and working professionals who know school-level maths and are new to data analytics and machine learning.';

export const LEVELS = ['Beginner', 'Intermediate', 'Advanced'];

export const BACKGROUNDS = [
  'New to data and statistics',
  'Know basic statistics',
  'Have used Excel or Python for data',
];

export const TOPICS = [
  {
    id: 'descriptive-stats',
    title: 'Descriptive statistics',
    blurb: 'Summarise a dataset with a few honest numbers.',
    subtopics: [
      'Mean, median and mode',
      'Range, variance and standard deviation',
      'Outliers and skew',
      'Types of data',
    ],
  },
  {
    id: 'data-cleaning',
    title: 'Data cleaning',
    blurb: 'Fix missing, duplicate and inconsistent values before analysis.',
    subtopics: [
      'Missing values',
      'Duplicates and inconsistent entries',
      'Handling outliers',
      'Scaling and encoding',
    ],
  },
  {
    id: 'data-viz',
    title: 'Choosing the right chart',
    blurb: 'Match the chart to the question you are asking of the data.',
    subtopics: [
      'Bar and line charts',
      'Histograms and box plots',
      'Scatter plots',
      'Misleading charts',
    ],
  },
  {
    id: 'correlation',
    title: 'Correlation and causation',
    blurb: 'Read relationships between variables without over-claiming.',
    subtopics: [
      'Reading the correlation coefficient',
      'Correlation is not causation',
      'Confounding variables',
    ],
  },
  {
    id: 'ml-types',
    title: 'Types of machine learning',
    blurb: 'Tell supervised from unsupervised, regression from classification.',
    subtopics: [
      'Supervised learning',
      'Unsupervised learning',
      'Regression vs classification',
      'Features and labels',
    ],
  },
  {
    id: 'linear-regression',
    title: 'Linear regression',
    blurb: 'Fit a straight line, predict with it, and measure its error.',
    subtopics: [
      'Slope and intercept',
      'Making predictions',
      'Residuals, MAE and RMSE',
      'R-squared',
    ],
  },
  {
    id: 'classification-metrics',
    title: 'Classification and the confusion matrix',
    blurb: 'Pick between accuracy, precision and recall for a given problem.',
    subtopics: [
      'Reading a confusion matrix',
      'Accuracy',
      'Precision and recall',
      'Choosing a metric',
    ],
  },
  {
    id: 'model-evaluation',
    title: 'Train/test split and overfitting',
    blurb: 'Check that a model works on data it has not seen.',
    subtopics: [
      'Train, validation and test sets',
      'Overfitting',
      'Underfitting',
      'Cross-validation',
    ],
  },
];

export function getTopic(id) {
  return TOPICS.find((t) => t.id === id) || null;
}
