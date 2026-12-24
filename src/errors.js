/** A problem the person can understand and act on. Anything else is a bug and shows a general message. */
class Problem extends Error {
  constructor(message, status = 400, field = null) { super(message); this.status = status; this.field = field; }
}
const notFound = () => new Problem('We couldn’t find that page or report.', 404);
const notAllowed = () => new Problem('Your account can’t do that.', 403);
module.exports = { Problem, notFound, notAllowed };
