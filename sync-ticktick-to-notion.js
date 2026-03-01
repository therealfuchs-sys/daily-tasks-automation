#!/usr/bin/env node

const https = require('https');

// Configuration
const TICKTICK_TOKEN = process.env.TICKTICK_TOKEN;
const NOTION_TOKEN = process.env.NOTION_TOKEN;
const NOTION_DATABASE_ID = process.env.NOTION_DATABASE_ID;

const TICKTICK_API = 'https://ticktick.com/api/v2';
const NOTION_API = 'https://api.notion.com/v1';

// Helper: Make HTTPS requests
function makeRequest(url, options = {}) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const requestOptions = {
      hostname: urlObj.hostname,
      path: urlObj.pathname + urlObj.search,
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...options.headers,
      },
    };

    const req = https.request(requestOptions, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          resolve({
            status: res.statusCode,
            body: data ? JSON.parse(data) : null,
          });
        } catch (e) {
          resolve({
            status: res.statusCode,
            body: data,
          });
        }
      });
    });

    req.on('error', reject);
    if (options.body) {
      req.write(JSON.stringify(options.body));
    }
    req.end();
  });
}

// Get today's date in YYYY-MM-DD format
function getTodayDate() {
  const date = new Date();
  return date.toISOString().split('T')[0];
}

// Parse TickTick due date
function parseDueDate(dueDateStr) {
  if (!dueDateStr) return null;
  // TickTick format: YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss
  return dueDateStr.split('T')[0];
}

// Determine status: Overdue, Today, or Upcoming
function getStatus(dueDate) {
  if (!dueDate) return 'Upcoming';
  const today = getTodayDate();
  if (dueDate < today) return 'Overdue';
  if (dueDate === today) return 'Today';
  return 'Upcoming';
}

// Map priority number to text
function getPriorityLabel(priority) {
  if (priority === 0) return 'Low';
  if (priority === 1) return 'Medium';
  if (priority === 2) return 'High';
  return 'Medium';
}

// Fetch tasks from TickTick
async function fetchTickTickTasks() {
  console.log('Fetching tasks from TickTick...');
  const response = await makeRequest(`${TICKTICK_API}/tasks`, {
    headers: {
      'Authorization': `Bearer ${TICKTICK_TOKEN}`,
    },
  });

  if (response.status !== 200) {
    throw new Error(`TickTick API error: ${response.status}`);
  }

  const tasks = response.body.data || [];
  const today = getTodayDate();

  // Filter: only tasks due today or overdue, with "work" or "me" tags
  return tasks.filter((task) => {
    const dueDate = parseDueDate(task.dueDate);
    const isDueOrOverdue = !dueDate || dueDate <= today;
    const hasTag = (task.tags || []).includes('work') || (task.tags || []).includes('me');
    return isDueOrOverdue && hasTag;
  });
}

// Create or update Notion database item
async function upsertNotionTask(task) {
  const dueDate = parseDueDate(task.dueDate);
  const status = getStatus(dueDate);
  const category = (task.tags || []).includes('work') ? 'Work' : 'Personal';
  const priority = getPriorityLabel(task.priority);

  const notionPage = {
    parent: {
      database_id: NOTION_DATABASE_ID,
    },
    properties: {
      'Task Name': {
        title: [
          {
            text: {
              content: task.title,
            },
          },
        ],
      },
      Category: {
        select: {
          name: category,
        },
      },
      Priority: {
        select: {
          name: priority,
        },
      },
      Status: {
        select: {
          name: status,
        },
      },
      'Completion %': {
        number: task.progress || 0,
      },
    },
  };

  if (dueDate) {
    notionPage.properties['Due Date'] = {
      date: {
        start: dueDate,
      },
    };
  }

  try {
    const response = await makeRequest(`${NOTION_API}/pages`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${NOTION_TOKEN}`,
        'Notion-Version': '2022-06-28',
      },
      body: notionPage,
    });

    if (response.status === 200 || response.status === 201) {
      console.log(`✓ Created: ${task.title}`);
      return true;
    } else {
      console.error(`✗ Failed to create ${task.title}: ${response.status}`, response.body);
      return false;
    }
  } catch (error) {
    console.error(`Error creating task ${task.title}:`, error.message);
    return false;
  }
}

// Main execution
async function main() {
  try {
    // Validate tokens
    if (!TICKTICK_TOKEN || !NOTION_TOKEN || !NOTION_DATABASE_ID) {
      throw new Error('Missing required environment variables: TICKTICK_TOKEN, NOTION_TOKEN, NOTION_DATABASE_ID');
    }

    console.log(`Running Daily Tasks Sync at ${new Date().toISOString()}`);
    console.log('---');

    // Fetch tasks
    const tasks = await fetchTickTickTasks();
    console.log(`Found ${tasks.length} tasks due today or overdue`);

    // Upsert to Notion
    let successCount = 0;
    for (const task of tasks) {
      const success = await upsertNotionTask(task);
      if (success) successCount++;
    }

    console.log('---');
    console.log(`Sync complete: ${successCount}/${tasks.length} tasks synced`);
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

main();
