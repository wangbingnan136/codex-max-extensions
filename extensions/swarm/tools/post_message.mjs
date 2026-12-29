export default (args, { threadId, service }) => service('swarm').call(threadId, 'post_message', args);
