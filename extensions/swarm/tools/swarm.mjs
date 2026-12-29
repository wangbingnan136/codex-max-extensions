export default (args, { threadId, service }) => service('swarm').call(threadId, 'swarm', args);
