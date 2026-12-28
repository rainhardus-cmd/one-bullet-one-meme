// A private anvil chain for the demo and the gas figures. Nothing leaves this machine.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { ContractFactory, JsonRpcProvider } from 'ethers';

const freePort = () => new Promise((resolve, reject) => {
  const server = createServer();
  server.on('error', reject).listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});

export async function startChain(timestamp) {
  const port = await freePort();
  const child = spawn('anvil', ['--port', String(port), '--timestamp', String(timestamp), '--silent'], { stdio: 'inherit' });
  const stop = () => child.kill();
  process.on('exit', stop);
  const url = `http://127.0.0.1:${port}`;
  const provider = new JsonRpcProvider(url, 31337, { staticNetwork: true, cacheTimeout: -1, pollingInterval: 50 });
  for (let i = 0; ; i++) {
    try { await provider.getBlockNumber(); break; } catch (err) {
      if (i > 100) throw err;
      await new Promise(r => setTimeout(r, 100));
    }
  }
  return {
    url, provider, stop,
    signer: i => provider.getSigner(i),
    async warpTo(time) { await provider.send('evm_setNextBlockTimestamp', [time]); await provider.send('evm_mine', []); },
    async now() { return (await provider.getBlock('latest')).timestamp; },
  };
}

export function artifact(file, name = file) {
  return JSON.parse(readFileSync(new URL(`../out/${file}.sol/${name}.json`, import.meta.url), 'utf8'));
}

export async function deploy(signer, file, args = [], name = file) {
  const { abi, bytecode } = artifact(file, name);
  const contract = await new ContractFactory(abi, bytecode.object, signer).deploy(...args);
  await contract.waitForDeployment();
  return contract;
}
