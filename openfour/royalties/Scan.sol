// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
interface F{function allPairs(uint256) external view returns(address);}
interface P{function token0() external view returns(address);function token1() external view returns(address);}
contract Scan{ // deployless: returns the tokens in pairs [from,to) that answer rateFounder()
  constructor(address f,uint256 from,uint256 to){
    address[] memory out=new address[]((to-from)*2);uint256 k;
    for(uint256 i=from;i<to;++i){address p=F(f).allPairs(i);
      for(uint256 s;s<2;++s){address t=s==0?P(p).token0():P(p).token1();
        uint160 e=uint160(t)&0xffff; if(e!=0xffff&&e!=0x4444)continue; // four.meme's address endings
        (bool ok,bytes memory r)=t.staticcall{gas:30000}(abi.encodeWithSignature("rateFounder()"));
        if(ok&&r.length==32){out[k++]=t;out[k++]=p;}}}
    assembly{mstore(out,k)} bytes memory b=abi.encode(out);
    assembly{return(add(b,32),mload(b))}
  }}
