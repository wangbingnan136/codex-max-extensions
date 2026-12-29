export default (args, { threadId, service }) => service('swarm').call(threadId, 'read_board', args);
