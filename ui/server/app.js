const express = require('express');
const fs = require('fs');
const path = require('path');
const { AppError, ValidationError } = require('./errors');

const DEFAULT_WEB_DIST = path.resolve(__dirname, '../web/dist');

function createApp({ repo, manager, webDist = DEFAULT_WEB_DIST }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '200kb' }));

  const route = (handler) => (req, res, next) => {
    try {
      handler(req, res, next);
    } catch (error) {
      next(error);
    }
  };

  app.get('/api/health', route((req, res) => {
    res.json({ ok: true, dbPath: repo.dbPath });
  }));

  app.get('/api/tests', route((req, res) => {
    res.json(repo.listItems());
  }));

  app.post('/api/tests', route((req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new ValidationError('Request body must be an object.');
    }

    if (body.type === 'api') {
      res.status(201).json(repo.createApiWorkflow(body));
      return;
    }
    if (body.type === 'log') {
      res.status(201).json(repo.createLogScenario(body));
      return;
    }

    throw new ValidationError('Request body "type" must be "api" or "log".');
  }));

  app.patch('/api/tests/step', route((req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new ValidationError('Request body must be an object.');
    }

    const detail = repo.updateApiStep(body.id, body);
    if (!detail) {
      res.status(404).json({ error: `API step not found: ${body.id}` });
      return;
    }
    res.json(detail);
  }));

  app.get('/api/tests/detail', route((req, res) => {
    const type = req.query.type;
    if (type !== 'api' && type !== 'log') {
      throw new ValidationError('Query parameter "type" must be "api" or "log".');
    }

    let id;
    if (type === 'api') {
      id = typeof req.query.id === 'string' ? req.query.id : '';
      if (!id) throw new ValidationError('API workflow detail needs a non-empty "id".');
    } else {
      id = Number(req.query.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new ValidationError('Log scenario detail needs a positive integer "id".');
      }
    }

    const detail = repo.getItemDetail(type, id);
    if (!detail) {
      res.status(404).json({ error: `${type === 'api' ? 'API workflow' : 'Log scenario'} not found: ${id}` });
      return;
    }
    res.json(detail);
  }));

  app.post('/api/runs', route((req, res) => {
    const run = manager.start(req.body?.items, req.body?.environment);
    res.status(201).json(run);
  }));

  app.get('/api/runs', route((req, res) => {
    res.json({ runs: manager.listRuns() });
  }));

  app.get('/api/runs/:id', route((req, res) => {
    res.json(manager.getRun(req.params.id));
  }));

  app.post('/api/runs/:id/cancel', route((req, res) => {
    res.json(manager.cancel(req.params.id));
  }));

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const indexHtml = path.join(webDist, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(express.static(webDist));
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      res.sendFile(indexHtml);
    });
  }

  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    if (error instanceof AppError) {
      res.status(error.status).json({ error: error.message, code: error.code });
      return;
    }
    if (error?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Request body must be valid JSON.' });
      return;
    }
    console.error(error);
    res.status(500).json({ error: 'Unexpected server error.' });
  });

  return app;
}

module.exports = { createApp, DEFAULT_WEB_DIST };
