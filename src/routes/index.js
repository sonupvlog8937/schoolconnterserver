const router = require('express').Router();

router.use('/auth', require('./auth.routes'));
router.use('/payments', require('./payment.routes'));
router.use('/master-data', require('./masterData.routes'));
router.use('/uploads', require('./upload.routes'));
router.use('/teachers', require('./teacher.routes'));
router.use('/schools', require('./school.routes'));
router.use('/jobs', require('./job.routes'));
router.use('/applications', require('./application.routes'));
router.use('/posts', require('./post.routes'));
router.use('/social', require('./social.routes'));
router.use('/search', require('./search.routes'));
router.use('/messages', require('./message.routes'));
router.use('/notifications', require('./notification.routes'));
router.use('/directory', require('./directory.routes'));
router.use('/admin', require('./admin.routes'));
router.use('/privacy', require('./privacy.routes'));
router.use('/monitoring', require('./monitoring.routes'));
router.use('/sliders', require('./slider.routes'));

module.exports = router;
