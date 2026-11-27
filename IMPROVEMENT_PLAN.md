# Solar File Tracker - Professional Improvement Plan

## Current State Analysis

### Architecture Overview
- **Backend**: Express.js + SQLite (better-sqlite3)
- **Frontend**: Single-page vanilla JS (no build step)
- **Auth**: JWT + bcrypt, in-memory rate limiting
- **Database**: WAL mode, foreign keys enabled

---

## 🐛 Bugs Found

### Critical
| # | Bug | Location | Impact |
|---|-----|----------|--------|
| 1 | SQL Injection in file update | `server.js:245` | Column names interpolated directly |
| 2 | Race condition in login brute-force | `server.js:64-70` | Map not shared across instances |
| 3 | Backup cleanup on error | `server.js:281` | Temp files may leak |
| 4 | No CSRF protection | Entire API | CSRF attacks possible |

### High
| # | Bug | Location | Impact |
|---|-----|----------|--------|
| 5 | JWT secret auto-generation not crypto-secure | `server.js:24` | Predictable secrets possible |
| 6 | Date timezone inconsistency | Frontend/Backend | Wrong dates in different TZ |
| 7 | No request size validation | `server.js:107` | DoS via large payloads |
| 8 | Frontend double-submit possible | `index.html:474` | Duplicate updates |

### Medium
| # | Bug | Location | Impact |
|---|-----|----------|--------|
| 9 | Import doesn't validate phone format | `server.js:79` | Invalid data enters system |
| 10 | kW validation allows 0/negative | `server.js:88` | Invalid capacity values |
| 11 | No pagination on `/api/data` | `server.js:197` | Memory issues with large datasets |
| 12 | Soft refresh race condition | `index.html:492` | Stale data shown |

### Low
| # | Bug | Location | Impact |
|---|-----|----------|--------|
| 13 | No API versioning | All routes | Breaking changes hard |
| 14 | Health check too basic | `server.js:114` | K8s readiness not supported |
| 15 | Error messages leak stack traces | `server.js:288` | Info disclosure in production |

---

## ✨ Missing Features (Priority Order)

### P0 - Must Have (Production Ready)
1. **CSRF Protection** - Double-submit cookie pattern
2. **Rate Limiting** - Per-IP, per-user, per-endpoint (Redis-backed for scaling)
3. **Input Validation Middleware** - Zod/Joi schemas for all endpoints
4. **Pagination & Cursors** - `/api/data?page=1&limit=50`
5. **Audit Logging** - Immutable log of all changes
6. **Password Reset Flow** - Email-based (or admin-initiated)
7. **API Versioning** - `/api/v1/` prefix
8. **Proper Health Checks** - `/health/live`, `/health/ready`
9. **Request Validation** - Body size, content-type, sanitization
10. **Error Tracking** - Structured logging + Sentry-ready

### P1 - Should Have (Professional Grade)
11. **Bulk Operations** - Multi-select, bulk status update, bulk assign
12. **Advanced Filters** - Date ranges, multi-select stages, custom fields
13. **File Attachments** - Upload PDFs/images per file (minIO/S3/local)
14. **Activity Feed** - Real-time updates via SSE/WebSocket
15. **Dashboard Charts** - Chart.js: stuck trend, completion rate, team workload
16. **Export Improvements** - PDF reports, custom columns, scheduled exports
17. **User Preferences** - Dark mode, language, timezone, density
18. **Keyboard Shortcuts** - Power user navigation
19. **PWA Support** - Service worker, manifest, offline-first
20. **Mobile Optimizations** - Touch gestures, responsive tables

### P2 - Nice to Have (Advanced)
21. **Webhooks** - File created, stage changed, stuck alerts
22. **Reports Module** - Weekly/monthly PDF/Email summaries
23. **Role Granularity** - Viewer, Manager, Admin (RBAC)
24. **Data Retention** - Auto-archive completed files after N days
25. **Search Enhancement** - Full-text search (SQLite FTS5)
26. **Import/Export Templates** - Save column mappings
27. **Multi-tenant** - Organization isolation
28. **OpenAPI/Swagger** - Auto-generated docs
29. **Telegram/Email Notifications** - Stuck alerts, daily digests
30. **Audit Trail UI** - Per-file change history with diff

---

## 🏗️ Technical Debt & Refactoring

### Backend
- [ ] Split `server.js` into routes/controllers/services
- [ ] Add TypeScript types (JSDoc at minimum)
- [ ] Extract config to `config.js` with validation
- [ ] Add middleware: cors, helmet, compression, morgan
- [ ] Unit tests for all helpers (cleanFile, normType, etc.)
- [ ] Integration tests for all endpoints
- [ ] Database migration system
- [ ] Structured logging (pino/winston)

### Frontend
- [ ] Split `index.html` into modules (ESM)
- [ ] Add build step (Vite) for minification, hashing
- [ ] State management (signals or tiny store)
- [ ] Component library (modal, table, form, toast)
- [ ] Unit tests (Vitest)
- [ ] E2E tests (Playwright)
- [ ] Accessibility (ARIA, keyboard nav, contrast)
- [ ] i18n system (Hindi/English)

### DevOps
- [ ] Dockerfile + docker-compose
- [ ] GitHub Actions CI/CD
- [ ] Staging environment
- [ ] Backup verification script
- [ ] Monitoring (Prometheus metrics)
- [ ] Dependency scanning (Dependabot)

---

## 📋 Implementation Sequence

### Phase 1: Security & Stability (Week 1)
1. Fix SQL injection
2. Add CSRF protection
3. Fix rate limiting (Redis or better in-memory)
4. Add request validation middleware
5. Fix JWT secret generation
6. Add proper health checks
7. Fix backup cleanup

### Phase 2: Core Features (Week 2)
8. Pagination & cursors
9. Audit logging
10. Password reset (admin-initiated)
11. API versioning
12. Structured error handling

### Phase 3: UX & Professional Features (Week 3)
13. Bulk operations
14. Advanced filters
15. Dashboard charts
16. File attachments
17. User preferences (dark mode)

### Phase 4: Advanced (Week 4+)
18. PWA
19. Real-time updates
20. Webhooks
21. Reports module
22. OpenAPI docs

---

## 🎯 Quick Wins (Do First)
- [ ] Fix SQL injection (30 min)
- [ ] Add request validation (1 hr)
- [ ] Add pagination (2 hr)
- [ ] Fix backup cleanup (15 min)
- [ ] Add dark mode toggle (2 hr)
- [ ] Keyboard shortcuts (1 hr)
- [ ] Loading states on forms (30 min)
- [ ] Toast for errors (already has)

---

## 📊 Metrics to Track
- API response times (p50, p95, p99)
- Error rates by endpoint
- Active users / DAU
- Files created per day
- Stuck file count trend
- Backup success rate
- Test coverage %