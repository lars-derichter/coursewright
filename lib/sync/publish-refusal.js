/**
 * What a run says about an item Canvas will not unpublish, whether the list of
 * the module's items said so beforehand (`unpublishable: false`) or the request
 * came back refused.
 */
const UNPUBLISH_REFUSED =
  'it says it is not published here, and Canvas does not allow unpublishing ' +
  "it. That is how Canvas treats the course's front page, and an assignment, " +
  'a graded discussion or a quiz that students have submitted to. It stays ' +
  'published there, and every run says this until `published: true` is back ' +
  'in the file. To keep it from students all the same, give it an ' +
  'availability date in Canvas, or make another page the front page first.';

module.exports = { UNPUBLISH_REFUSED };
