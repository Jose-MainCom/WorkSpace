import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseExperience, parseEducation, groupSkills, leadWith, tidyDates, parseSkillGroups, matchingGroup } from '../src/resume-parse.js';

test('experience: the usual header layouts, wrapped bullets, bullets without a mark', () => {
  const jobs = parseExperience(`Acme Corp — Austin, TX                      Jan 2019 - Mar 2021
Senior Software Engineer
- Led a team of 5 engineers building a React and Node.js platform used by 2M users
- Cut page load time by 45% by moving rendering to Next.js and adding a CDN
  cache in front of the API

Software Engineer | Globex | Remote | 06/2016 – 12/2018
• Wrote Python services
• Owned the PostgreSQL schema

Frontend Developer at Initech
2014 - 2016
Built the customer portal in Angular.
Maintained CI pipelines in Jenkins.

Senior Software Engineer, Birch Payments (2021 – present)
• Built ASP.NET Core APIs used by 40 teams`);
  assert.deepEqual(jobs.map((j) => [j.title, j.company, j.location, j.dates, j.bullets.length]), [
    ['Senior Software Engineer', 'Acme Corp', 'Austin, TX', 'Jan 2019 – Mar 2021', 2],
    ['Software Engineer', 'Globex', 'Remote', '06/2016 – 12/2018', 2],
    ['Frontend Developer', 'Initech', '', '2014 – 2016', 2],
    ['Senior Software Engineer', 'Birch Payments', '', '2021 – Present', 1],
  ]);
  assert.equal(jobs[0].bullets[1], 'Cut page load time by 45% by moving rendering to Next.js and adding a CDN cache in front of the API');
  assert.deepEqual(parseExperience('Did many things at many places.\nAnd more.'), [], 'unreadable: kept as written by the caller');

  // PDF text without bullet marks, "Title | Company" + "Dates | Place", and a job continued after a page break
  const pdf = parseExperience(`Senior Software Engineer (.NET) | Northwind
September 2024 – Present | Lynn, MA
Own the billing platform built on ASP.NET Core and Azure, used by 300 customers.
Designed 20+ REST APIs and microservices for the payments team
Software Engineer (.NET) | Contoso Systems, Inc.
January 2022 – August 2024 | Flower Mound, TX
Built web applications with C#, .NET and SQL Server.
Optimized queries, reducing average response time by 30%.

Software Engineer (.NET) | Contoso Systems, Inc. (continued)
Investigated defects across UI, API, and database layers; wrote unit tests.
Mentored two junior engineers on code reviews
Junior .NET Developer | Fabrikam Software
May 2019 – December 2021 | Houston, TX
Implemented 20+ features and resolved 15 defects.`);
  assert.deepEqual(pdf.map((j) => [j.title, j.company, j.location, j.dates, j.bullets.length]), [
    ['Senior Software Engineer (.NET)', 'Northwind', 'Lynn, MA', 'September 2024 – Present', 2],
    ['Software Engineer (.NET)', 'Contoso Systems, Inc.', 'Flower Mound, TX', 'January 2022 – August 2024', 4],
    ['Junior .NET Developer', 'Fabrikam Software', 'Houston, TX', 'May 2019 – December 2021', 1],
  ]);
});

test('education, skill groups, bullets first, dates', () => {
  assert.deepEqual(parseEducation('B.S. Computer Science, Texas State University, 2018'),
    [{ degree: 'B.S. Computer Science', school: 'Texas State University', dates: '2018', details: '' }]);
  assert.deepEqual(parseEducation('University of Texas at Austin — Austin, TX\nMaster of Science in Computer Science, 2014 – 2016\nGPA 3.8'),
    [{ degree: 'Master of Science in Computer Science', school: 'University of Texas at Austin', dates: '2014 – 2016', details: 'GPA 3.8' }]);
  assert.deepEqual(groupSkills(['C#', 'React', 'Azure', 'Docker', 'PostgreSQL', 'Git', 'SQL'], ['Docker', 'SQL']), [
    { group: 'Languages', items: ['SQL', 'C#'] }, { group: 'Frontend', items: ['React'] }, { group: 'Databases', items: ['PostgreSQL'] },
    { group: 'Cloud & DevOps', items: ['Docker', 'Azure'] }, { group: 'Tools & Practices', items: ['Git'] },
  ]);
  assert.deepEqual(leadWith(['Wrote docs', 'Built a React app', 'Ran the Azure and SQL migration'], ['Azure', 'SQL']),
    ['Ran the Azure and SQL migration', 'Wrote docs', 'Built a React app']);
  assert.equal(tidyDates('jan 2020 to present'), 'Jan 2020 – Present');
});

// a two-column PDF's text (made up): each job's dates and place come after its first bullets
const TWO_COLUMN = `Senior Data Engineer (Remote), Juniper Labs
•Build streaming pipelines with Python and Kafka for 40 product teams, cutting data delay from hours to
minutes.
•Own the warehouse models in dbt and Snowflake,
including tests and documentation.
03/2022 – present
Denver, CO
•Lead on-call for the data platform and mentor two engineers.
•Moved batch jobs to Airflow, saving 12 hours of manual work a week.
Data Engineer (Hybrid), Pine Analytics
•Wrote Spark jobs for billing reports.
06/2019 – 02/2022
Boulder, CO
•Built the first data quality checks.`;

test('experience: dates and place in the middle of a job\'s bullets (two-column PDFs), wrapped lines', () => {
  const jobs = parseExperience(TWO_COLUMN);
  assert.deepEqual(jobs.map((j) => [j.title, j.company, j.dates, j.location, j.bullets.length]), [
    ['Senior Data Engineer', 'Juniper Labs', '03/2022 – Present', 'Denver, CO (Remote)', 4],
    ['Data Engineer', 'Pine Analytics', '06/2019 – 02/2022', 'Boulder, CO (Hybrid)', 2],
  ]);
  assert.equal(jobs[0].bullets[1], 'Own the warehouse models in dbt and Snowflake, including tests and documentation.', 'joined after a trailing comma');
  assert.match(jobs[0].bullets[0], /hours to minutes\.$/);
  // a date line before the next job's title still starts that job
  const usual = parseExperience('Engineer, Acme\n• Built A\n2020 – 2021\nDeveloper, Birch\n• Built B');
  assert.deepEqual(usual.map((j) => [j.title, j.company]), [['Engineer', 'Acme'], ['Developer', 'Birch']]);
});

test('skills: the resume\'s own groups, with wrapped lists', () => {
  const groups = parseSkillGroups(`Language
Python, TypeScript, SQL
Backend & APIs
FastAPI, Flask, REST APIs, AI
Inference Services
AI & Machine Learning
Computer Vision, Large Language Models (LLMs),
Retrieval-Augmented Generation (RAG), Vector Search
Cloud & DevOps
Microsoft Azure, Docker`);
  assert.deepEqual(groups, [
    { group: 'Language', items: ['Python', 'TypeScript', 'SQL'] },
    { group: 'Backend & APIs', items: ['FastAPI', 'Flask', 'REST APIs', 'AI Inference Services'] },
    { group: 'AI & Machine Learning', items: ['Computer Vision', 'Large Language Models (LLMs)', 'Retrieval-Augmented Generation (RAG)', 'Vector Search'] },
    { group: 'Cloud & DevOps', items: ['Microsoft Azure', 'Docker'] },
  ]);
  assert.deepEqual(parseSkillGroups('Languages: Go, Rust\nTools: Git, Make'), [{ group: 'Languages', items: ['Go', 'Rust'] }, { group: 'Tools', items: ['Git', 'Make'] }]);
  assert.deepEqual(parseSkillGroups('C#, .NET, Azure'), [], 'one list: no groups');
  assert.equal(matchingGroup(groups, 'Languages').group, 'Language');
  assert.equal(matchingGroup(groups, 'AI / ML').group, 'AI & Machine Learning');
  assert.equal(matchingGroup(groups, 'Backend').group, 'Backend & APIs');
  assert.equal(matchingGroup(groups, 'Testing'), null);
});
